require('dotenv').config(); // .env 파일 로드

const express = require('express');  // Spring의 @SpringBootApplication 같은 거
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io'); // 실시간 통신
const db = require('./db'); // DB 연결

const app = express(); // Express 앱 생성

// 포트, 허용 Origin 은 환경마다 달라서 .env 로 관리 (없으면 기존 값 사용)
const PORT = process.env.PORT || 4000;
const CORS_ORIGINS = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim())
  : ["http://localhost:3000", "http://52.78.28.91", "http://52.78.28.91:4000"];

app.use(cors({
  origin: CORS_ORIGINS,
  credentials: true
}));

app.use(express.json()); // JSON 파싱

const server = http.createServer(app); // HTTP 서버 생성

// Socket.io 붙이기 (HTTP 와 같은 Origin 정책)
const io = new Server(server, {
  cors: {
    origin: CORS_ORIGINS,
    credentials: true
  }
});

// 라우터 + Socket + 서버 시작
const chatRoutes = require('./routes/chatRoutes'); // /chat으로 시작하는 URL은 chatRoutes가 처리
app.use('/chat', chatRoutes);

/*
  저장된 채팅 조회 API
  새로고침 시 이전 대화 복구용
*/
app.get('/messages', (req, res) => { // 채팅 내역 조회 API

  const sql = `
    SELECT *
    FROM chatbot_messages
    ORDER BY created_at ASC
  `;

  db.query(sql, (err, results) => {

    // DB 조회 실패
    if (err) {

      console.error(err);

      return res.status(500).json({
        error: '채팅 조회 실패'
      });
    }

    // 채팅 목록 반환
    res.json(results);

  });

});

// socket 연결
require('./socket/chatSocket')(io); // 소켓 이벤트 등록

server.listen(PORT, () => {
  console.log(`서버 실행됨 (port ${PORT})`);
});
