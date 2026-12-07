# 인터넷에 올리기 (Google Cloud Run)

PC를 켜 두지 않아도 `https://…run.app/office` 주소로 가상 사무실과 사이트가 열리게 하는 방법입니다.
처음 한 번만 설정하면, 그 뒤로는 main에 합쳐질 때마다 Google이 자동으로 새 버전을 올립니다(보통 5~10분).

- Firebase 프로젝트: `gen-lang-client-0766782260`
- 저장소: `ninelabor99/NINELABOR`, 브랜치 `main`
- 배포 방식: 저장소의 `Dockerfile`

## 1. 결제 켜기

1. https://console.cloud.google.com 에 Firebase와 같은 Google 계정으로 로그인합니다.
2. 위쪽 프로젝트 선택에서 `gen-lang-client-0766782260`을 고릅니다.
3. 왼쪽 메뉴 → **결제** → 결제 계정을 연결합니다.
   (Cloud Run은 접속이 없을 때 꺼져 있어 사무실 규모 사용량이면 요금이 거의 들지 않지만, 한도·요금은 콘솔에서 확인하세요.)

## 2. 비밀값 3개 저장 (Secret Manager)

콘솔 위 검색창에 **Secret Manager** → 사용 설정 → **보안 비밀 만들기**를 3번 합니다. 이 값들은 채팅·메일에 붙여넣지 마세요.

| 이름 | 값 |
| --- | --- |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → **새 비공개 키 생성**으로 받은 JSON 파일 내용 전체 |
| `RRN_ENCRYPTION_KEY` | 지금 쓰는 값이 있으면 **반드시 같은 값**(다르면 이미 저장된 주민번호를 못 읽습니다). 처음이면 긴 무작위 문자열 |
| `GEMINI_API_KEY` | AI 상담용 Gemini 키 (없으면 AI 상담만 꺼짐) |

## 3. Cloud Run 서비스 만들기 (자동 배포 연결)

1. 검색창에 **Cloud Run** → **서비스 만들기**(또는 "저장소 연결").
2. **저장소에서 지속적으로 배포(GitHub)** 를 고르고 **Cloud Build 설정**:
   - GitHub 계정 연결 → 저장소 `ninelabor99/NINELABOR`
   - 브랜치: `^main$`
   - 빌드 유형: **Dockerfile**, 위치 `/Dockerfile`
3. 서비스 이름: `nine-site` / 리전: **asia-northeast3 (서울)**
4. 인증: **인증되지 않은 호출 허용** (홈페이지라 누구나 접속해야 합니다. 자료는 로그인과 Firestore 규칙이 지킵니다.)
5. 최소 인스턴스 `0`, 컨테이너 포트 `8080`
6. **변수 및 보안 비밀** 탭 → **보안 비밀 참조** → 2번의 3개를 같은 이름의 환경변수로 연결합니다.
   권한 안내가 뜨면 "Secret Manager 보안 비밀 접근자" 권한 부여를 누릅니다.
7. **만들기**. 몇 분 뒤 위쪽에 `https://nine-site-….run.app` 주소가 나옵니다.

## 4. 로그인 허용 주소 추가

Firebase 콘솔 → **Authentication** → 설정 → **승인된 도메인** → 도메인 추가 →
3번에서 받은 주소에서 `https://`를 뺀 부분(`nine-site-….run.app`)을 넣습니다. 이걸 해야 관리자 로그인이 됩니다.

## 5. 저장 권한 규칙 올리기

Firebase 콘솔 → **Firestore Database** → **규칙** 탭 → 저장소의 `firestore.rules` 내용 전체를 붙여넣고 **게시**.
(사업장 급여 설정을 서버에 저장하는 규칙이 들어 있습니다.)

## 확인

- `https://nine-site-….run.app/office` → 가상 사무실
- `https://nine-site-….run.app/api/health` → `{"status":"ok"}`

## 이후

코드 수정이 main에 합쳐지면 Cloud Build가 자동으로 다시 빌드·배포합니다.
진행 상황은 콘솔 → Cloud Build → 기록에서 볼 수 있습니다.
