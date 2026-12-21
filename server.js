require("dotenv").config();
const express = require("express");
const session = require("express-session");
const http = require("http");
const path = require("path");
const Database = require("better-sqlite3");
const { Server } = require("socket.io");

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, { cors: { origin: false } });
const db = new Database(process.env.DB_FILE || "owaikin.sqlite");
const PORT = Number(process.env.PORT || 3000);
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const CHANNEL = (process.env.TWITCH_CHANNEL || "").toLowerCase();

if (!process.env.SESSION_SECRET) throw new Error("SESSION_SECRET is required");
if (!process.env.TWITCH_CLIENT_ID || !process.env.TWITCH_CLIENT_SECRET || !CHANNEL) {
  console.warn("Twitch OAuth is not configured. Add Twitch credentials and TWITCH_CHANNEL to .env");
}

db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  twitch_id TEXT PRIMARY KEY,
  login TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT NOT NULL,
  balance INTEGER NOT NULL DEFAULT 0,
  last_earned_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  twitch_id TEXT NOT NULL,
  login TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT NOT NULL,
  action_key TEXT NOT NULL,
  action_label TEXT NOT NULL,
  cost INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'queued',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS actions_status_created ON actions(status, created_at);
`);
const getUser = db.prepare("SELECT * FROM users WHERE twitch_id=?");
const upsertUser = db.prepare(`
INSERT INTO users(twitch_id,login,display_name,avatar_url,balance,created_at)
VALUES(@id,@login,@display_name,@avatar_url,0,@now)
ON CONFLICT(twitch_id) DO UPDATE SET login=excluded.login,display_name=excluded.display_name,avatar_url=excluded.avatar_url
`);
const getStream = async () => {
  const tokenRes = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: {"Content-Type":"application/x-www-form-urlencoded"},
    body: new URLSearchParams({
      client_id: process.env.TWITCH_CLIENT_ID,
      client_secret: process.env.TWITCH_CLIENT_SECRET,
      grant_type: "client_credentials"
    })
  });
  if (!tokenRes.ok) throw new Error("Twitch app-token request failed");
  const token = await tokenRes.json();
  const r = await fetch(`https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(CHANNEL)}`, {
    headers: {"Client-ID":process.env.TWITCH_CLIENT_ID,"Authorization":`Bearer ${token.access_token}`}
  });
  if (!r.ok) throw new Error("Twitch stream status request failed");
  const data = await r.json();
  return data.data && data.data.length > 0;
};

app.use(express.json({limit:"32kb"}));
app.use(session({
  name:"owaikin.sid",
  secret:process.env.SESSION_SECRET,
  resave:false,
  saveUninitialized:false,
  cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:7*24*60*60*1000}
}));
app.use(express.static(path.join(__dirname,"public")));

function requireUser(req,res,next) {
  if (!req.session.user) return res.status(401).json({error:"Нужно войти через Twitch"});
  next();
}
function publicUser(row) {
  return {id:row.twitch_id,login:row.login,displayName:row.display_name,avatar:row.avatar_url,balance:row.balance};
}

app.get("/auth/twitch", (req,res) => {
  if (!process.env.TWITCH_CLIENT_ID) return res.status(503).send("Twitch OAuth ещё не настроен.");
  const state = require("crypto").randomBytes(24).toString("hex");
  req.session.oauthState = state;
  const u = new URL("https://id.twitch.tv/oauth2/authorize");
  u.search = new URLSearchParams({
    client_id:process.env.TWITCH_CLIENT_ID,
    redirect_uri:`${BASE_URL}/auth/twitch/callback`,
    response_type:"code",
    scope:"user:read:email",
    state
  }).toString();
  res.redirect(u.toString());
});

app.get("/auth/twitch/callback", async (req,res) => {
  try {
    if (!req.query.code || !req.query.state || req.query.state !== req.session.oauthState) return res.status(400).send("OAuth state mismatch");
    delete req.session.oauthState;
    const tokenRes = await fetch("https://id.twitch.tv/oauth2/token", {
      method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({
        client_id:process.env.TWITCH_CLIENT_ID,client_secret:process.env.TWITCH_CLIENT_SECRET,
        code:req.query.code,grant_type:"authorization_code",redirect_uri:`${BASE_URL}/auth/twitch/callback`
      })
    });
    if (!tokenRes.ok) throw new Error("Не удалось получить Twitch token");
    const token = await tokenRes.json();
    const userRes = await fetch("https://api.twitch.tv/helix/users", {
      headers:{"Client-ID":process.env.TWITCH_CLIENT_ID,"Authorization":`Bearer ${token.access_token}`}
    });
    if (!userRes.ok) throw new Error("Не удалось получить профиль Twitch");
    const data = await userRes.json();
    const t = data.data[0];
    const user = {id:t.id,login:t.login,display_name:t.display_name,avatar_url:t.profile_image_url,now:Date.now()};
    upsertUser.run(user);
    req.session.user = {id:t.id,login:t.login,displayName:t.display_name,avatar:t.profile_image_url};
    res.redirect("/");
  } catch(e) { console.error(e); res.status(500).send("Ошибка входа через Twitch. Проверь настройки приложения."); }
});

app.post("/auth/logout", (req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/me", requireUser, (req,res)=>{
  const u=getUser.get(req.session.user.id);
  res.json({user:publicUser(u),channel:CHANNEL});
});
app.get("/api/actions", (req,res)=>res.json({actions:[
  {key:"kick_tree",label:"Пнуть ёлку",emoji:"🥾",cost:1},
  {key:"decorate_tree",label:"Украсить ёлку",emoji:"🎄",cost:1},
  {key:"snowball",label:"Кинуть снежок",emoji:"❄️",cost:1},
  {key:"build_snowman",label:"Слепить снеговика",emoji:"⛄",cost:1},
  {key:"dance",label:"Танцевать",emoji:"🕺",cost:1},
  {key:"chaos",label:"Устроить хаос",emoji:"💥",cost:1},
  {key:"pee_tree",label:"Справить нужду у ёлки",emoji:"🚽",cost:1},
  {key:"sled",label:"Прокатиться на санках",emoji:"🛷",cost:1},
  {key:"gift",label:"Подарить сюрприз",emoji:"🎁",cost:1}
]}));

app.post("/api/actions/:key/activate", requireUser, (req,res)=>{
  const allowed = new Set(["kick_tree","decorate_tree","snowball","build_snowman","dance","chaos","pee_tree","sled","gift"]);
  if (!allowed.has(req.params.key)) return res.status(400).json({error:"Неизвестное действие"});
  const u=getUser.get(req.session.user.id);
  if (!u || u.balance < 1) return res.status(400).json({error:"Не хватает звёздочек"});
  const labels = {
    kick_tree:"Пнуть ёлку",decorate_tree:"Украсить ёлку",snowball:"Кинуть снежок",
    build_snowman:"Слепить снеговика",dance:"Танцевать",chaos:"Устроить хаос",
    pee_tree:"Справить нужду у ёлки",sled:"Прокатиться на санках",gift:"Подарить сюрприз"
  };
  const transaction = db.transaction(()=>{
    db.prepare("UPDATE users SET balance=balance-1 WHERE twitch_id=?").run(u.twitch_id);
    const info=db.prepare(`INSERT INTO actions(twitch_id,login,display_name,avatar_url,action_key,action_label,cost,created_at)
      VALUES(?,?,?,?,?,?,1,?)`).run(u.twitch_id,u.login,u.display_name,u.avatar_url,req.params.key,labels[req.params.key],Date.now());
    return db.prepare("SELECT * FROM actions WHERE id=?").get(info.lastInsertRowid);
  });
  const action=transaction();
  io.emit("action:queued",action);
  res.json({ok:true,balance:getUser.get(u.twitch_id).balance,action});
});

app.get("/api/actions/recent",(req,res)=>{
  const rows=db.prepare("SELECT id,login,display_name,avatar_url,action_key,action_label,status,created_at FROM actions ORDER BY id DESC LIMIT 20").all();
  res.json({actions:rows});
});

// Client heartbeat: awards one star per completed minute while Twitch reports the channel live.
// The browser must send playing=true only while its embedded Twitch player is actually playing.
// This is best-effort activity validation, not proof against a modified client.
app.post("/api/watch/heartbeat", requireUser, async (req,res)=>{
  if (req.body?.playing !== true) return res.json({awarded:0,reason:"player_not_playing"});
  try {
    const live=await getStream();
    if (!live) return res.json({awarded:0,reason:"channel_offline"});
    const now=Date.now();
    const u=getUser.get(req.session.user.id);
    const tx=db.transaction(()=>{
      const current=getUser.get(u.twitch_id);
      if (!current.last_earned_at) {
        db.prepare("UPDATE users SET last_earned_at=? WHERE twitch_id=?").run(now,u.twitch_id);
        return 0;
      }
      const elapsed=now-current.last_earned_at;
      const minutes=Math.floor(elapsed/60000);
      if (minutes<1) return 0;
      db.prepare("UPDATE users SET balance=balance+?,last_earned_at=? WHERE twitch_id=?").run(minutes,current.last_earned_at+minutes*60000,u.twitch_id);
      return minutes;
    });
    const awarded=tx();
    res.json({awarded,balance:getUser.get(u.twitch_id).balance});
  } catch(e) { console.error(e);res.status(503).json({error:"Не удалось проверить эфир Twitch"}); }
});

// OBS browser source: /overlay.html?token=OBS_TOKEN
io.use((socket,next)=>{
  if (socket.handshake.auth?.token && socket.handshake.auth.token===process.env.OBS_TOKEN) return next();
  next(new Error("unauthorized"));
});
io.on("connection",socket=>{
  socket.emit("overlay:connected",{ok:true});
  socket.on("action:done",({id})=>{
    if (Number.isInteger(Number(id))) db.prepare("UPDATE actions SET status='done' WHERE id=?").run(Number(id));
  });
});

app.get("/api/health",(req,res)=>res.json({ok:true,service:"owaikin-snow-chaos",twitchConfigured:!!(process.env.TWITCH_CLIENT_ID&&process.env.TWITCH_CLIENT_SECRET&&CHANNEL)}));
httpServer.listen(PORT,()=>console.log(`Owaikin Snow Chaos server: ${BASE_URL}`));
