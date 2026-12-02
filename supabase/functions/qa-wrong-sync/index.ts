// qa-wrong-sync: 오답노트 가족 단일 가족 전체 기록 동기화 Edge Function
// (local-only -> family-sync 단계, 2026-12-02 작성)
//
// 설계 원칙:
// - 브라우저(anon/publishable key)는 family_snapshots를 직접 읽거나 쓸 수 없음(RLS로 차단됨).
//   이 함수만 SUPABASE_SERVICE_ROLE_KEY(RLS 우회)를 사용해 대신 읽고 쓴다.
// - 쓰기 전에 반드시: (1) 로그인된 사용자인지, (2) 그 사용자가 이 가족의
//   "externally_verified" 보호자인지를 서버에서 직접 확인한다. 클라이언트가
//   보낸 family_id나 승인 여부는 절대 그대로 믿지 않는다.
// - 쓰기는 CAS(Compare-And-Swap) 방식: 클라이언트가 "내가 알고 있던 버전 번호"를
//   같이 보내야 하고, 그 번호가 서버의 현재 번호와 다르면 거부(409)한다 —
//   두 기기가 동시에 저장해서 한쪽 기록이 덮어써지는 사고를 막기 위함.
// - 사진은 이 버전에서 동기화하지 않는다(용량·보안 문제로 범위 밖). 오답 텍스트·
//   풀이·메모·복습 이력만 동기화 대상이다.

import {createClient} from 'npm:@supabase/supabase-js@2';

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store, max-age=0',
  'x-content-type-options': 'nosniff',
};

// 실제로 이 함수를 호출할 수 있는 출처만 허용. 다른 사이트에서 토큰을 훔쳐
// 호출해도 Origin이 다르면 거부된다(1차 방어선; 진짜 방어는 JWT 검증).
const ALLOWED_ORIGINS = new Set([
  'https://jinbh99-arch.github.io',
  'http://127.0.0.1:4173',
  'http://127.0.0.1:8931',
]);

const MAX_SNAPSHOT_BYTES = 450000; // family_snapshots.snapshot_text 여유 한도(대략 450KB)

function corsHeaders(origin: string | null) {
  return {
    'access-control-allow-origin': origin ?? '',
    vary: 'Origin',
    'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  };
}

function respond(status: number, body: unknown, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...corsHeaders(origin) },
  });
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin');
  const send = (status: number, body: unknown) => respond(status, body, origin);

  if (!origin || !ALLOWED_ORIGINS.has(origin)) {
    return new Response(null, { status: 403, headers: JSON_HEADERS });
  }
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...JSON_HEADERS, ...corsHeaders(origin), 'cache-control': 'no-store' } });
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return send(405, { error: 'METHOD_NOT_ALLOWED' });
  }

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) {
    return send(503, { error: 'STAGING_BACKEND_UNAVAILABLE' });
  }

  const authorization = req.headers.get('authorization') || '';
  const match = /^Bearer ([A-Za-z0-9._~-]{50,12000})$/.exec(authorization);
  if (!match) return send(401, { error: 'AUTH_REQUIRED' });
  const token = match[1];

  try {
    // 1) 이 토큰이 실제로 로그인된 사용자의 것인지 Supabase Auth 서버에 직접 확인.
    //    (토큰 내용을 그냥 디코딩해서 믿지 않는다 — 서버에 물어봐서 확인한다.)
    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: 'Bearer ' + token } },
    });
    const userRes = await authClient.auth.getUser(token);
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const userId = userRes.data?.user?.id;
    if (userRes.error || !uuidRe.test(String(userId || '')) || userRes.data.user.is_anonymous === true) {
      return send(401, { error: 'AUTH_REQUIRED' });
    }

    // 2) service_role로 RLS를 우회해 "이 사람이 외부 검증된 보호자인가"를 직접 조회.
    //    브라우저가 보낸 family_id는 절대 쓰지 않고, 서버가 DB에서 직접 찾는다.
    // guardian_memberships / family_snapshots 테이블은 public이 아니라 qa44 스키마에 있다.
    const admin = createClient(url, serviceKey, { auth: { persistSession: false }, db: { schema: 'qa44' } });
    const membership = await admin
      .from('guardian_memberships')
      .select('family_id,revoked_at,verification_source,verified_at,consent_verified_at')
      .eq('guardian_user_id', userId)
      .eq('role', 'guardian')
      .eq('verification_source', 'externally_verified')
      .is('revoked_at', null)
      .not('verified_at', 'is', null)
      .not('consent_verified_at', 'is', null)
      .limit(1)
      .maybeSingle();

    if (membership.error || !membership.data?.family_id) {
      return send(403, { error: 'GUARDIAN_NOT_VERIFIED' });
    }
    const familyId = membership.data.family_id;

    if (req.method === 'GET') {
      const snap = await admin
        .from('family_snapshots')
        .select('revision,snapshot_text,content_sha256,updated_at')
        .eq('family_id', familyId)
        .maybeSingle();
      if (snap.error) return send(503, { error: 'SNAPSHOT_READ_FAILED' });
      return send(200, {
        revision: snap.data?.revision ?? 0,
        snapshotText: snap.data?.snapshot_text ?? null,
        updatedAt: snap.data?.updated_at ?? null,
      });
    }

    // POST: CAS 쓰기
    let body: { expectedRevision?: unknown; snapshotText?: unknown };
    try {
      body = await req.json();
    } catch {
      return send(400, { error: 'INVALID_BODY' });
    }
    const expectedRevision = body.expectedRevision;
    const snapshotText = body.snapshotText;
    if (typeof expectedRevision !== 'number' || !Number.isInteger(expectedRevision) || expectedRevision < 0) {
      return send(400, { error: 'INVALID_REVISION' });
    }
    if (typeof snapshotText !== 'string' || snapshotText.length === 0) {
      return send(400, { error: 'INVALID_SNAPSHOT' });
    }
    if (new TextEncoder().encode(snapshotText).length > MAX_SNAPSHOT_BYTES) {
      return send(413, { error: 'SNAPSHOT_TOO_LARGE' });
    }

    // family_snapshots 행이 아직 없으면(최초 1회) 만들어준다 — revision 0 가정하에만.
    const existing = await admin
      .from('family_snapshots')
      .select('revision')
      .eq('family_id', familyId)
      .maybeSingle();
    if (existing.error) return send(503, { error: 'SNAPSHOT_READ_FAILED' });

    const contentSha256 = await sha256Hex(snapshotText);

    if (!existing.data) {
      if (expectedRevision !== 0) return send(409, { error: 'REVISION_CONFLICT', currentRevision: 0 });
      const inserted = await admin.from('family_snapshots').insert({
        family_id: familyId,
        revision: 1,
        snapshot_text: snapshotText,
        content_sha256: contentSha256,
      });
      if (inserted.error) return send(503, { error: 'SNAPSHOT_WRITE_FAILED' });
      return send(200, { revision: 1 });
    }

    if (existing.data.revision !== expectedRevision) {
      return send(409, { error: 'REVISION_CONFLICT', currentRevision: existing.data.revision });
    }
    const updated = await admin
      .from('family_snapshots')
      .update({ revision: expectedRevision + 1, snapshot_text: snapshotText, content_sha256: contentSha256, updated_at: new Date().toISOString() })
      .eq('family_id', familyId)
      .eq('revision', expectedRevision);
    if (updated.error) return send(503, { error: 'SNAPSHOT_WRITE_FAILED' });
    return send(200, { revision: expectedRevision + 1 });
  } catch {
    // 제공자 오류·토큰·가족ID를 절대 그대로 노출하지 않는다.
    return send(503, { error: 'SYNC_UNAVAILABLE' });
  }
});
