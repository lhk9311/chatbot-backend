# SoftDesk AI — 소프트웨어 라이선스 헬프데스크 챗봇 (Backend)

사내 소프트웨어 설치·라이선스·반납 문의에 답하는 챗봇의 백엔드입니다.
등록된 FAQ로 먼저 답하고, FAQ에 없는 질문만 OpenAI(`gpt-4.1-mini`)로 넘기며, AI로 넘어간 문의는 관리자 화면에 미처리 문의로 띄웁니다.

- Frontend: [chatbot-frontend](https://github.com/lhk9311/chatbot-frontend)
- 블로그: [코드 구조 정리](https://lhk9311.tistory.com/13) · [AWS EC2 배포 정리](https://lhk9311.tistory.com/12)

<img src="./images/chatbot1.png" width="800"/>

## 기술 스택

| 구분 | 사용 기술 |
|---|---|
| Runtime / Framework | Node.js 20, Express 5 |
| 실시간 통신 | Socket.IO 4 |
| DB | MySQL 8 (`mysql2`) |
| AI | OpenAI API (`gpt-4.1-mini`) |
| 배포 | AWS EC2 (Ubuntu 24.04), PM2, Nginx |

## 설계 포인트

### 1. FAQ 우선, AI는 fallback

```mermaid
flowchart TD
    Q[사용자 질문] --> A{software_alias 에서<br/>소프트웨어명 검색}
    A --> F{faq 에서<br/>키워드 부분일치 검색}
    F -->|있음| R1[FAQ 답변 반환]
    F -->|없음| G[OpenAI 호출]
    G --> R2[AI 답변 반환]
    G --> ADM[admin-request 이벤트<br/>미처리 문의로 등록]
    R1 --> S[(chatbot_messages 저장)]
    R2 --> S
```

모든 질문을 LLM에 보내지 않고 FAQ를 먼저 조회합니다.

- **정확도**: 신청 절차, 반납 방법처럼 사내 규정이 정해진 질문은 LLM이 그럴듯하게 지어낼 위험이 있습니다. 검증된 FAQ 답변이 우선입니다.
- **비용·속도**: FAQ 응답은 DB 조회 한 번으로 끝나고 API 비용이 들지 않습니다.
- **FAQ 보강 루프**: AI로 넘어간 질문은 관리자에게 미처리 문의로 전달됩니다. 자주 들어오는 질문은 FAQ로 추가하면 다음부터 FAQ로 처리됩니다.

FAQ와 AI 처리 건수를 세어 처리율을 로그로 남깁니다 (`socket/chatSocket.js`의 `printStats`). FAQ로 얼마나 해결되는지가 이 구조의 핵심 지표라서 측정하도록 했습니다.

### 2. 자연어 질문을 키워드로 찾는 역방향 LIKE

처음에는 `question_keyword = ?` 완전일치로 검색해서 "설치 방법 알려줘" 같은 문장이 "설치" FAQ를 찾지 못했습니다.
그래서 **질문 문장이 FAQ 키워드를 포함하는지**를 검사하도록 방향을 바꿨습니다.

```sql
SELECT answer
FROM faq
WHERE LOWER(?) LIKE CONCAT('%', LOWER(question_keyword), '%')   -- ? = 사용자 질문 전체
ORDER BY CHAR_LENGTH(question_keyword) DESC                    -- 가장 구체적인(긴) 키워드 우선
LIMIT 1
```

- 일반적인 `컬럼 LIKE '%검색어%'`와 반대로, **입력값 LIKE 컬럼**입니다.
- "라이선스 반납"과 "반납"이 둘 다 맞으면 더 긴 "라이선스 반납"을 고릅니다.
- 소프트웨어명도 같은 방식으로 `software_alias`에서 찾습니다. "인텔리제이", "IntelliJ"처럼 부르는 이름이 여러 개라 별칭 테이블로 분리했습니다.

### 3. HTTP 대신 Socket.IO

OpenAI 응답은 수 초가 걸립니다. 질문을 보낸 뒤 연결을 유지하고, 답변이 준비되면 서버가 밀어주는 방식이 채팅에 자연스러워서 Socket.IO를 썼습니다.
같은 연결로 관리자 화면에 미처리 문의(`admin-request`)도 실시간으로 보냅니다.

## 인터페이스

### Socket 이벤트

| 방향 | 이벤트 | 데이터 | 설명 |
|---|---|---|---|
| Client → Server | `chat message` | `string` | 사용자 질문 |
| Server → Client | `chat response` | `string` | FAQ 또는 AI 답변 (질문한 소켓에만) |
| Server → Client | `admin-request` | `{ software, message, createdAt }` | AI로 넘어간 질문 (현재 전체 브로드캐스트) |

### HTTP API

| Method | Path | 설명 |
|---|---|---|
| GET | `/messages` | 채팅 이력 전체 조회 (새로고침 시 복구용) |
| GET | `/chat/faqs` | FAQ 목록 (소프트웨어명, 키워드, 답변, 카테고리) |
| GET | `/chat/messages` | `/messages`와 같은 기능 (중복) |
| POST | `/chat` | HTTP 기반 초기 버전. 현재 프론트에서 사용하지 않음 |

### 테이블 (코드에서 사용하는 컬럼 기준)

| 테이블 | 주요 컬럼 | 용도 |
|---|---|---|
| `software` | `id`, `name` | 소프트웨어 목록 |
| `software_alias` | `software_id`, `alias_name` | 소프트웨어 별칭 (검색용) |
| `faq` | `software_id`, `question_keyword`, `answer`, `category` | FAQ |
| `chatbot_messages` | `id`, `message`, `reply`, `created_at` | 대화 기록 |

## 프로젝트 구조

```text
chatbot-backend
 ├── server.js                  # Express + Socket.IO 초기화, CORS, /messages
 ├── db.js                      # MySQL 연결
 ├── routes/chatRoutes.js       # /chat 라우팅
 ├── controllers/chatController.js
 ├── services/openaiService.js  # OpenAI 호출 (askLLM)
 ├── socket/chatSocket.js       # 질문 처리: alias 검색 → FAQ 검색 → AI fallback
 └── .env.example
```

## 실행 방법

```bash
npm install
cp .env.example .env     # DB 접속 정보, OPENAI_API_KEY 입력
npm start                # node server.js
```

- `OPENAI_API_KEY`가 없으면 OpenAI 클라이언트 생성 단계에서 서버가 바로 종료됩니다.
- `CORS_ORIGINS`에 프론트 주소를 넣어야 브라우저에서 접속할 수 있습니다 (콤마로 구분).

## 배포

AWS EC2 한 대에 백엔드, MySQL, Nginx를 함께 올렸습니다. 자세한 과정은 [블로그](https://lhk9311.tistory.com/12)에 정리했습니다.

```text
[Browser] ──8082──> [Nginx: React 정적 파일]
    └──────4000──> [Node.js (PM2)] ──3306(내부)──> [MySQL]
```

- PM2로 프로세스를 관리합니다 (장애 시 재시작, 부팅 시 자동 실행).
- `.env`는 업로드하지 않고 서버에서 직접 작성했습니다.
- MySQL 3306은 보안그룹에서 열지 않았고, 백엔드만 내부에서 접속합니다.

## 트러블슈팅

### FAQ 완전일치 검색 실패

| | |
|---|---|
| 문제 | `question_keyword = ?` 방식이라 "설치 방법 알려줘"로는 "설치" FAQ를 찾지 못함 |
| 해결 | 질문 문장이 키워드를 포함하는지 검사하는 역방향 LIKE + 긴 키워드 우선 정렬 (설계 포인트 2) |

### 서버 배포 후 `Cannot find module 'mysql2'`

| | |
|---|---|
| 문제 | EC2에서 `npm install` 후 실행하면 `mysql2` 모듈을 찾지 못함 |
| 당시 조치 | 서버에서 `npm install mysql2`를 따로 실행 |
| 근본 원인 | `db.js`는 `mysql2`를 쓰는데 `package.json` 의존성에 빠져 있었음. 로컬에는 설치돼 있어서 몰랐음 |
| 수정 | `package.json`에 `mysql2` 추가. `node_modules`가 커밋돼 있던 것도 제거하고 `.gitignore`에 추가 |

의존성은 `package.json`이 기준이고, 깨끗한 환경에서 `npm install`만으로 실행되는지 확인해야 한다는 걸 배웠습니다.

### 포트 충돌, CORS

- EC2의 3000번을 다른 프로젝트(Docker)가 쓰고 있어서 4000번으로 변경
- 프론트 포트가 바뀔 때마다 CORS 오류 → 허용 Origin을 `.env`의 `CORS_ORIGINS`로 분리

## 개선할 점

코드를 다시 보면서 정리한 내용입니다. 위쪽일수록 실제 서비스라면 먼저 고쳐야 할 항목입니다.

### 사용자 구분이 없음

| 현재 | 문제 | 개선 방향 |
|---|---|---|
| `GET /messages`가 모든 사람의 대화를 반환 | A가 새로고침하면 B의 질문까지 보임 | 로그인 또는 세션 ID로 사용자를 구분하고 본인 대화만 조회 |
| `admin-request`를 `io.emit`으로 전체 전송 | 일반 사용자 화면에도 다른 사람의 미처리 문의가 보임 | 관리자만 `socket.join('admin')`, `io.to('admin').emit(...)` |
| 미처리 문의를 DB에 저장하지 않음 | 관리자가 새로고침하면 목록이 사라짐 | 처리 상태 컬럼을 두고 DB에 저장 |

### 소프트웨어 검색 결과가 FAQ 검색에 쓰이지 않음

alias로 "IntelliJ"를 찾아도 FAQ 쿼리에는 조건이 없어서, "IntelliJ 설치"라고 물으면 **다른 소프트웨어의 "설치" FAQ**가 나올 수 있습니다.
지금은 찾은 소프트웨어명이 AI 답변 앞의 문구에만 쓰입니다.

```sql
-- 개선 예: 찾은 소프트웨어의 FAQ를 우선, 없으면 공통 FAQ
WHERE LOWER(?) LIKE CONCAT('%', LOWER(question_keyword), '%')
ORDER BY (software_id = ?) DESC, CHAR_LENGTH(question_keyword) DESC
```

### LLM 운영

- **비용·남용**: 질문 길이나 빈도 제한이 없어서 소켓으로 반복 요청하면 그대로 API 비용이 됩니다. 입력 길이 제한, 사용자별 요청 제한(rate limit), 타임아웃이 필요합니다.
- **답변 신뢰도**: 사내 규정을 모르는 LLM이 그럴듯한 절차를 지어낼 수 있습니다. FAQ 내용을 프롬프트에 넣어 그 범위에서만 답하게 하거나(RAG), "AI 답변은 참고용이며 정확한 절차는 담당자에게 확인" 문구를 붙이는 방법이 있습니다.
- **프롬프트 중복**: 시스템 프롬프트가 `openaiService.js` 한 곳에만 있어야 합니다 (이번에 `server.js`의 중복 함수 제거).

### DB와 코드 구조

| 현재 | 개선 |
|---|---|
| `mysql.createConnection` 단일 연결. 끊기면 재연결 안 됨 | `mysql.createPool` |
| 콜백 3단 중첩, FAQ 조회 로직이 두 분기에 그대로 복사됨 | `mysql2/promise` + `async/await`로 바꾸고 `findSoftware()`, `findFaq()`, `answer()`로 분리 |
| 역방향 LIKE는 인덱스를 못 탐 (매 질문마다 FAQ 전체 스캔) | FAQ 수백 건까지는 문제없음. 늘어나면 FAQ를 메모리에 캐시하거나 전문검색 검토 |
| FAQ/AI 처리 건수가 메모리 변수 | 재시작하면 0으로 초기화. `chatbot_messages`에 `answer_source`(FAQ/AI) 컬럼을 두면 SQL로 기간별 통계 가능 |
| `/messages`와 `/chat/messages` 중복, 안 쓰는 `POST /chat` | 하나로 정리 |
