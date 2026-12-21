import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type TestServerHandle, startTestServer } from '../helpers/test-server.js';

describe('multi-user auth & per-user profile isolation', () => {
  let server: TestServerHandle;

  beforeEach(async () => {
    server = await startTestServer();
  });

  afterEach(async () => {
    const locals = server.app.locals as {
      authStore?: { close?: () => void };
      storeManager?: { closeAll?: () => void };
    };
    locals.authStore?.close?.();
    locals.storeManager?.closeAll?.();
    await server.close();
  });

  it('registers owner & member with isolated profiles/jobs, enforces 401 when logged out, and supports login/logout', async () => {
    // Initially no users exist
    const me0 = await fetch(`${server.baseUrl}/api/auth/me`).then((r) => r.json());
    expect(me0.hasUsers).toBe(false);
    expect(me0.authenticated).toBe(false);

    // 1. Register User A (first user -> owner)
    const regA = await fetch(`${server.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'alice@example.com',
        password: 'password123',
        displayName: 'Alice Owner',
      }),
    });
    expect(regA.status).toBe(201);
    const cookieA = regA.headers.get('set-cookie')?.split(';')[0] ?? '';
    const bodyA = (await regA.json()) as { ok: true; user: { role: string; email: string } };
    expect(bodyA.user.role).toBe('owner');
    expect(cookieA).toContain('jobsleft_session=');

    // Update Alice's profile & add a job
    const profA = await fetch(`${server.baseUrl}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ firstName: 'Alice', lastName: 'Owner', email: 'alice@example.com' }),
    });
    expect(profA.status).toBe(200);

    const jobA = await fetch(`${server.baseUrl}/api/jobs/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        title: 'Alice Exclusive Role',
        company: 'AliceCorp',
        url: 'https://example.com/alice-1',
        description: 'TypeScript and Python role for Alice.',
      }),
    });
    expect(jobA.status).toBe(201);

    // 2. Unauthenticated requests must now be rejected with 401
    const unauth = await fetch(`${server.baseUrl}/api/profile`);
    expect(unauth.status).toBe(401);

    // 3. Register User B (member -> gets isolated store!)
    const regB = await fetch(`${server.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'bob@example.com',
        password: 'password456',
        displayName: 'Bob Member',
      }),
    });
    expect(regB.status).toBe(201);
    const cookieB = regB.headers.get('set-cookie')?.split(';')[0] ?? '';
    const bodyB = (await regB.json()) as { ok: true; user: { role: string } };
    expect(bodyB.user.role).toBe('member');

    // Bob should have his own profile (NOT Alice's) and 0 jobs
    const bobProf = (await fetch(`${server.baseUrl}/api/profile`, {
      headers: { Cookie: cookieB },
    }).then((r) => r.json())) as { profile: { email: string; firstName: string } };
    expect(bobProf.profile.email).toBe('bob@example.com');
    expect(bobProf.profile.firstName).toBe('Bob');

    const bobJobs = (await fetch(`${server.baseUrl}/api/jobs`, {
      headers: { Cookie: cookieB },
    }).then((r) => r.json())) as { jobs: Array<{ title: string }> };
    expect(bobJobs.jobs).toHaveLength(0);

    // 4. Logout Alice -> her old session cookie is invalidated
    const logoutA = await fetch(`${server.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookieA },
    });
    expect(logoutA.status).toBe(200);

    const afterLogoutA = await fetch(`${server.baseUrl}/api/jobs`, {
      headers: { Cookie: cookieA },
    });
    expect(afterLogoutA.status).toBe(401);

    // 5. Wrong password fails with 401
    const badLogin = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'wrongpassword' }),
    });
    expect(badLogin.status).toBe(401);

    // 6. Valid login restores Alice's session and her own jobs
    const loginA = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'password123' }),
    });
    expect(loginA.status).toBe(200);
    const newCookieA = loginA.headers.get('set-cookie')?.split(';')[0] ?? '';

    const aliceJobs = (await fetch(`${server.baseUrl}/api/jobs`, {
      headers: { Cookie: newCookieA },
    }).then((r) => r.json())) as { jobs: Array<{ title: string }> };
    expect(aliceJobs.jobs).toHaveLength(1);
    expect(aliceJobs.jobs[0].title).toBe('Alice Exclusive Role');

    // 7. Bearer token auth works (for multi-user browser extension) & per-user Ollama config is isolated
    const loginB = (await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bob@example.com', password: 'password456' }),
    }).then((r) => r.json())) as { ok: true; token: string };
    expect(loginB.token).toBeTruthy();

    // Bob configures his own custom Ollama URL & model via Bearer token
    const saveBobCfg = await fetch(`${server.baseUrl}/api/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginB.token}`,
      },
      body: JSON.stringify({
        ollamaBaseUrl: 'https://ollama.bob-example.com',
        ollamaModel: 'qwen2.5:14b-instruct',
      }),
    });
    expect(saveBobCfg.status).toBe(200);
    const bobCfg = (await saveBobCfg.json()) as {
      ollamaBaseUrl: string;
      ollamaModel: string;
      usingHostDefaultModel: boolean;
    };
    expect(bobCfg.ollamaBaseUrl).toBe('https://ollama.bob-example.com');
    expect(bobCfg.ollamaModel).toBe('qwen2.5:14b-instruct');
    expect(bobCfg.usingHostDefaultModel).toBe(false);

    // Alice's config must remain untouched on the host default model!
    const aliceCfg = (await fetch(`${server.baseUrl}/api/config`, {
      headers: { Cookie: newCookieA },
    }).then((r) => r.json())) as {
      ollamaBaseUrl: string;
      usingHostDefaultModel: boolean;
    };
    expect(aliceCfg.ollamaBaseUrl).not.toBe('https://ollama.bob-example.com');
    expect(aliceCfg.usingHostDefaultModel).toBe(true);

    // 8. Security regressions: extension endpoints require auth & credentials are owner-only
    const unauthExt = await fetch(`${server.baseUrl}/api/extension/context/job_1`);
    expect(unauthExt.status).toBe(401);

    const memberCreds = await fetch(`${server.baseUrl}/api/extension/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginB.token}`,
      },
      body: JSON.stringify({ site: 'linkedin' }),
    });
    expect(memberCreds.status).toBe(403);

    // Unauthenticated /api/health redacts sensitive host paths
    const unauthHealth = (await fetch(`${server.baseUrl}/api/health`).then((r) => r.json())) as {
      ok: boolean;
      dataDir?: string;
      ollama?: { baseUrl?: string };
    };
    expect(unauthHealth.ok).toBe(true);
    expect(unauthHealth.dataDir).toBeUndefined();
    expect(unauthHealth.ollama?.baseUrl).toBeUndefined();

    // 9. Path traversal on projectFilePath is blocked (400 for owner, 403 for member)
    const ownerTraversal = await fetch(`${server.baseUrl}/api/resumes/library`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: newCookieA },
      body: JSON.stringify({ projectFilePath: 'resumes/../../.env' }),
    });
    expect(ownerTraversal.status).toBe(400);

    const memberProjectFile = await fetch(`${server.baseUrl}/api/resumes/library`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginB.token}` },
      body: JSON.stringify({ projectFilePath: 'sample-resume/test.txt' }),
    });
    expect(memberProjectFile.status).toBe(403);

    // 10. SSRF guards on ollamaBaseUrl (metadata IP -> 400, non-owner loopback -> 403)
    const ssrfMeta = await fetch(`${server.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginB.token}` },
      body: JSON.stringify({ ollamaBaseUrl: 'http://169.254.169.254/latest/meta-data' }),
    });
    expect(ssrfMeta.status).toBe(400);

    const ssrfLoopback = await fetch(`${server.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginB.token}` },
      body: JSON.stringify({ ollamaBaseUrl: 'http://127.0.0.1:6379' }),
    });
    expect(ssrfLoopback.status).toBe(403);

    const ssrfLan = await fetch(`${server.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginB.token}` },
      body: JSON.stringify({ ollamaBaseUrl: 'http://192.168.1.1:80' }),
    });
    expect(ssrfLan.status).toBe(403);

    // 11. Change password works and allows login with new password
    const changePw = await fetch(`${server.baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginB.token}` },
      body: JSON.stringify({ currentPassword: 'password456', newPassword: 'newpassword789' }),
    });
    expect(changePw.status).toBe(200);

    const loginNewPw = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bob@example.com', password: 'newpassword789' }),
    });
    expect(loginNewPw.status).toBe(200);
  });
});
