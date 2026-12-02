# 가족 동기화 최초 설정 SQL v1.0 (2026-12-02)

**버전:** v1.0 · **작성일:** 2026-12-02

Supabase 대시보드 왼쪽 메뉴의 **SQL Editor**에 들어가서, 아래 전체를 복사해 붙여넣고 **Run**을 누르세요. 이 작업은 **딱 한 번만** 하면 됩니다.

이 SQL은:
- "우리 가족"이라는 가족 그룹을 하나 만들고
- **테스트용 계정(uriaitest00@gmail.com, UID `8582846c-b8d1-4f60-934c-31b26fbbb772`)**을 그 가족의 **"확인된 보호자"**로 등록합니다. 먼저 이 계정으로 동기화가 잘 되는지 확인한 뒤, 문제없으면 진짜 계정으로 바꾸시면 됩니다.

```sql
begin;

insert into qa44.families (family_id)
values ('a1a1a1a1-0000-4000-8000-000000000001')
on conflict (family_id) do nothing;

insert into qa44.guardian_memberships
  (family_id, guardian_user_id, role, verification_source, verified_at, consent_verified_at)
values
  ('a1a1a1a1-0000-4000-8000-000000000001',
   '8582846c-b8d1-4f60-934c-31b26fbbb772',
   'guardian', 'externally_verified', now(), now())
on conflict (family_id, guardian_user_id) do update
  set verification_source = 'externally_verified',
      verified_at = now(),
      consent_verified_at = now(),
      revoked_at = null;

commit;
```

**실행 후 확인하는 법:** 같은 SQL Editor에서 아래를 한 번 더 실행해 결과가 1줄 나오면 성공입니다.

```sql
select * from qa44.guardian_memberships
where guardian_user_id = '8582846c-b8d1-4f60-934c-31b26fbbb772';
```

## 테스트가 끝나고 진짜 계정(jinbh99@gmail.com)으로 바꾸고 싶다면

같은 가족(family_id `a1a1a1a1-0000-4000-8000-000000000001`)에 실제 계정도 보호자로 추가하면 됩니다. UID는 `13318079-b65b-437c-a1bd-f16a53865bcd`입니다.

```sql
insert into qa44.guardian_memberships
  (family_id, guardian_user_id, role, verification_source, verified_at, consent_verified_at)
values
  ('a1a1a1a1-0000-4000-8000-000000000001',
   '13318079-b65b-437c-a1bd-f16a53865bcd',
   'guardian', 'externally_verified', now(), now())
on conflict (family_id, guardian_user_id) do update
  set verification_source = 'externally_verified',
      verified_at = now(),
      consent_verified_at = now(),
      revoked_at = null;
```

(두 계정 모두 등록해두고 둘 다 써도 됩니다 — 같은 family_id를 쓰면 같은 가족 기록을 공유합니다.)

## 나중에 배우자도 추가하고 싶다면

배우자의 구글 계정으로 한 번 로그인시켜서 Authentication → Users에 UID가 생기면, 그 UID로 위와 같은 `insert into qa44.guardian_memberships` 문을 한 번 더 실행하면 됩니다(family_id는 위와 동일하게 `a1a1a1a1-0000-4000-8000-000000000001` 사용).

## 나중에 접근 권한을 거두고 싶다면 (철회)

```sql
update qa44.guardian_memberships
set revoked_at = now()
where guardian_user_id = '<해당 UID>';
```
