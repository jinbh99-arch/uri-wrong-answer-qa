// family-sync-client.mjs — 가족 동기화 클라이언트 (2026-12-02, 로컬 단일기기판 다음 단계)
//
// 기존 index.html(5500줄 이상, 매우 정밀하게 방어적으로 짜여진 코드)을 직접 건드리지 않고,
// 별도 페이지(family-sync.html)에서만 동작하도록 분리했습니다 — 기존 앱 회귀 위험을 없애기 위함.
//
// 범위(의도적 축소):
// - 동기화 대상은 "오답 텍스트·풀이·메모·복습 이력"(mistakes 저장소)만. 사진은 포함하지 않음
//   (용량·속도·보안 모두 이유 — 사진은 당분간 각 기기에만 남음).
// - 병합 방식은 "안전한 추가 병합"만 수행: 클라우드에만 있는 기록은 이 기기에 추가하고,
//   이 기기에만 있는 기록은 그대로 둔다. 어느 쪽도 자동으로 지우지 않는다.
//   (삭제는 반드시 각 기기에서 직접 수행.)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const PROJECT_URL = 'https://hnpbwxgpwpellgeusjim.supabase.co';
// 공개(publishable) 키 — 브라우저에 노출되는 게 정상인 키입니다(비밀키 아님).
const PUBLISHABLE_KEY = 'sb_publishable_MxRDT4iLkykSApfRHukUhA_H9KOcRJb';
const SYNC_FUNCTION_URL = PROJECT_URL + '/functions/v1/qa-wrong-sync';
const DB_NAME = 'uriaimath-github-qa-v224-only';

const client = createClient(PROJECT_URL, PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

function openAppDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      for (const name of ['mistakes', 'photos', 'settings']) {
        if (!d.objectStoreNames.contains(name)) d.createObjectStore(name);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('저장소 열기 실패'));
  });
}

async function readAllMistakes(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('mistakes', 'readonly');
    const req = tx.objectStore('mistakes').getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function mergeMistakes(db, incoming) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('mistakes', 'readwrite');
    const store = tx.objectStore('mistakes');
    let added = 0;
    for (const rec of incoming) {
      if (!rec || typeof rec.id !== 'string') continue;
      const getReq = store.get(rec.id);
      getReq.onsuccess = () => {
        if (!getReq.result) {
          // 사진 필드는 이 동기화 범위 밖이므로 hasPhoto만 false로 둔다(사진은 각 기기 로컬 보관).
          store.put({ ...rec, hasPhoto: false }, rec.id);
          added++;
        }
      };
    }
    tx.oncomplete = () => resolve(added);
    tx.onerror = () => reject(tx.error);
  });
}

async function authHeader() {
  const { data } = await client.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error('NOT_LOGGED_IN');
  return 'Bearer ' + token;
}

export const familySync = {
  async signInWithGoogle() {
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.href },
    });
    if (error) throw error;
  },
  async getUserEmail() {
    const { data } = await client.auth.getUser();
    return data?.user?.email || null;
  },
  async signOut() {
    await client.auth.signOut();
  },

  // 클라우드에서 최신 상태를 받아 이 기기에 "추가 병합"
  async pullAndMerge() {
    const auth = await authHeader();
    const res = await fetch(SYNC_FUNCTION_URL, { headers: { authorization: auth } });
    const body = await res.json();
    if (!res.ok) throw new Error(body?.error || 'PULL_FAILED');
    if (!body.snapshotText) return { records: 0, added: 0, revision: body.revision ?? 0 };
    const snapshot = JSON.parse(body.snapshotText);
    const db = await openAppDb();
    const added = await mergeMistakes(db, snapshot.records || []);
    return { records: (snapshot.records || []).length, added, revision: body.revision };
  },

  // 이 기기의 전체 기록(텍스트만)을 클라우드에 올림 (CAS: revision이 바뀌어 있으면 충돌 반환)
  async push(expectedRevision) {
    const auth = await authHeader();
    const db = await openAppDb();
    const records = (await readAllMistakes(db)).map((r) => {
      const { ...rest } = r;
      delete rest.hasPhoto; // 사진 보유 여부는 기기마다 다를 수 있어 동기화 데이터에서 제외
      return rest;
    });
    const snapshotText = JSON.stringify({ format: 'family-sync-text-only-v1', exportedAt: new Date().toISOString(), records });
    const res = await fetch(SYNC_FUNCTION_URL, {
      method: 'POST',
      headers: { authorization: auth, 'content-type': 'application/json' },
      body: JSON.stringify({ expectedRevision, snapshotText }),
    });
    const body = await res.json();
    if (res.status === 409) return { conflict: true, currentRevision: body.currentRevision };
    if (!res.ok) throw new Error(body?.error || 'PUSH_FAILED');
    return { conflict: false, revision: body.revision, count: records.length };
  },

  // 현재 서버 revision만 가볍게 확인(충돌 여부 미리 보기용)
  async currentRevision() {
    const auth = await authHeader();
    const res = await fetch(SYNC_FUNCTION_URL, { headers: { authorization: auth } });
    const body = await res.json();
    if (!res.ok) throw new Error(body?.error || 'CHECK_FAILED');
    return body.revision ?? 0;
  },
};
