-- QA44 뒤이은 수정: service_role에 schema 권한 부여 (2026-12-02)
--
-- 배경: qa44_supabase_staging_rls.sql(2026-11-08)은 의도적으로 service_role에게
-- 아무 권한도 주지 않았다(원문 주석: "Do not grant this role to ... service-role
-- JS in the browser"). 대신 qa44_sync_writer라는 별도 NOLOGIN 역할을 만들어, 진짜
-- 운영 서버가 SET ROLE로 전환해 쓰도록 설계했다.
--
-- 그런데 Supabase Edge Function(qa-wrong-sync, 2026-12-02 추가)은 supabase-js의
-- PostgREST 클라이언트를 쓰는데, PostgREST는 SET ROLE 방식이 아니라 요청마다
-- JWT/API 키가 가리키는 역할로 직접 질의한다. service_role 키는 서버 환경변수
-- (SUPABASE_SERVICE_ROLE_KEY)로만 주입되고 브라우저에는 절대 노출되지 않으므로,
-- "service-role JS in the browser" 금지 취지는 그대로 지켜진다 — 다만 그 service_role이
-- 실제로 qa44 테이블을 읽고 쓰려면 SQL 권한 자체가 있어야 한다.
--
-- 이 GRANT가 없으면 qa-wrong-sync가 보낸 모든 조회가 permission denied로 실패하고,
-- 코드는 이를 "보호자 미확인"과 구분 없이 처리해 늘 GUARDIAN_NOT_VERIFIED를 반환한다
-- (실제 겪은 증상, 2026-12-02 Jin님 실기기 테스트로 발견).
--
-- RLS는 그대로 FORCE 상태로 켜져 있지만, service_role은 Supabase가 기본적으로
-- BYPASSRLS 속성을 부여하므로 RLS 정책 자체는 우회한다. 즉 이 GRANT는 "SQL 문법상
-- 질의할 자격"만 주는 것이고, qa-wrong-sync 코드 자체가 여전히 "보호자로 확인된
-- family_id만 조회" 로직을 서버에서 직접 재검증한다(클라이언트가 보낸 family_id는
-- 절대 신뢰하지 않음).

GRANT USAGE ON SCHEMA qa44 TO service_role;
GRANT SELECT, INSERT, UPDATE ON qa44.families, qa44.guardian_memberships, qa44.family_snapshots TO service_role;
