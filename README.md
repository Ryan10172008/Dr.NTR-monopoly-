# 環遊世界大富翁・連線版

Node.js + Express + Socket.IO，2–4 人用房間代碼／邀請連結連線遊玩。

## 本機執行

```bash
npm install
npm start
```

開啟 http://localhost:3000

## 部署到 Render

1. 把這個資料夾上傳到 GitHub（不要上傳 node_modules）。
2. Render Dashboard → New → Web Service（不要選 Static Sites，連線版需要伺服器）。
3. 連接 GitHub repo，設定：
   - Environment / Runtime: Node
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: Free（免費方案閒置會休眠，第一次開啟要等喚醒）
4. 按 Create Web Service，等部署完成後會拿到 `https://你的名稱.onrender.com` 連結。
5. 開啟連結建立房間，按「複製邀請連結」傳給朋友，朋友輸入名字就能加入。

注意：房間資料存在伺服器記憶體，Render 重啟或休眠喚醒後進行中的房間會消失，重新開房即可。
