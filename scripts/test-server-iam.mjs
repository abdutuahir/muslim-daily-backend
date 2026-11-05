import { initDatabases, deenbotDb } from '../src/db/connection.js';
import app from '../src/app.js';
import http from 'http';

async function runTests() {
  console.log('=== TEST 1: Initializing Database & Executing Migrations ===');
  await initDatabases();
  console.log('✓ Databases initialized and column migrations completed.');

  // Check new columns in users table
  const userColumns = await deenbotDb.all('PRAGMA table_info(users)');
  const colNames = userColumns.map((c) => c.name);
  console.log('Users columns:', colNames.join(', '));
  const requiredCols = ['avatar', 'google_id', 'provider', 'roles', 'status', 'last_login_at'];
  for (const rc of requiredCols) {
    if (!colNames.includes(rc)) {
      throw new Error(`Missing expected column: ${rc}`);
    }
  }
  console.log('✓ All expected IAM columns exist in users table.');

  // Check seeded users
  console.log('\n=== TEST 2: Inspecting Seeded Multi-Role Accounts ===');
  const users = await deenbotDb.all('SELECT id, username, email, roles, avatar, provider, status FROM users');
  console.log(`Found ${users.length} users:`);
  for (const u of users) {
    console.log(` - [${u.id}] ${u.username.padEnd(16)} <${u.email}> | Roles: ${u.roles} | Provider: ${u.provider}`);
  }

  // Check seeded community groups
  console.log('\n=== TEST 3: Inspecting Seeded Community Study Circles ===');
  const groups = await deenbotDb.all('SELECT id, name, slug, category FROM community_groups');
  console.log(`Found ${groups.length} groups:`);
  for (const g of groups) {
    console.log(` - [${g.id}] ${g.name.padEnd(35)} (${g.slug || 'no-slug'}) | Category: ${g.category}`);
  }

  // Start temporary server for HTTP endpoints test
  console.log('\n=== TEST 4: Testing API Endpoints via HTTP ===');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(5099, '127.0.0.1', resolve));
  const BASE_URL = 'http://127.0.0.1:5099/api';

  try {
    // 4.1 Test Health
    const healthRes = await fetch('http://127.0.0.1:5099/health');
    const health = await healthRes.json();
    console.log('✓ /health status:', health.status);

    // 4.2 Test Google OAuth simulated login / registration
    const googleRes = await fetch(`${BASE_URL}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile: {
          name: 'Zuhayr Developer',
          email: 'zuhayr.dev@gmail.com',
          googleId: 'google_test_99999',
          avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150',
        },
      }),
    });
    const googleData = await googleRes.json();
    if (!googleData.success || !googleData.token) {
      throw new Error(`Google auth failed: ${JSON.stringify(googleData)}`);
    }
    console.log('✓ Google Sign-In / Onboarding succeeded for:', googleData.user.username);
    console.log('  Token issued, roles:', googleData.user.roles, '| Active group:', googleData.activeGroup?.groupName);

    // 4.3 Test /auth/me with Bearer token
    const meRes = await fetch(`${BASE_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${googleData.token}` },
    });
    const meData = await meRes.json();
    console.log('✓ /auth/me returned:', meData.user.email, '| Permissions count:', meData.permissions.length);

    // 4.4 Test /api/roles
    const rolesRes = await fetch(`${BASE_URL}/roles`);
    const rolesData = await rolesRes.json();
    console.log(`✓ /api/roles returned ${rolesData.roles.length} system roles:`, rolesData.roles.map((r) => r.id).join(', '));

    // 4.5 Test Admin Users List
    const adminUser = await deenbotDb.get('SELECT id FROM users WHERE username = ?', ['abdu_edris']);
    const usersRes = await fetch(`${BASE_URL}/admin/users`, {
      headers: { 'x-user-id': String(adminUser.id) },
    });
    const usersData = await usersRes.json();
    console.log(`✓ /api/admin/users returned ${usersData.users.length} users with group rosters.`);

    // 4.6 Test Group Member assignment & removal
    const firstGroup = groups[0];
    const assignRes = await fetch(`${BASE_URL}/social/groups/${firstGroup.id}/members`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': String(adminUser.id),
      },
      body: JSON.stringify({
        username: googleData.user.username,
        role: 'admin',
      }),
    });
    const assignData = await assignRes.json();
    console.log(`✓ Assigned role 'admin' in group ${firstGroup.id}:`, assignData.message);

    // Verify member list
    const membersRes = await fetch(`${BASE_URL}/social/groups/${firstGroup.id}/members`, {
      headers: { 'x-user-id': String(adminUser.id) },
    });
    const membersData = await membersRes.json();
    console.log(`✓ /social/groups/${firstGroup.id}/members returned ${membersData.total} members.`);

    // 4.7 Test Audit Log
    const auditRes = await fetch(`${BASE_URL}/roles/audit`, {
      headers: { 'x-user-id': String(adminUser.id) },
    });
    const auditData = await auditRes.json();
    console.log(`✓ /api/audit returned ${auditData.total} audit logs. Recent action:`, auditData.auditLogs[0]?.action);

    // Clean up test user
    await deenbotDb.run('DELETE FROM users WHERE google_id = ?', ['google_test_99999']);
    await deenbotDb.run('DELETE FROM group_members WHERE username = ?', [googleData.user.username]);
    console.log('✓ Cleaned up test user.');

    console.log('\n✅ ALL SERVER USER MANAGEMENT & GOOGLE AUTH TESTS PASSED!');
  } finally {
    server.close();
  }
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
