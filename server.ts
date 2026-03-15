import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import multer from "multer";
import { google } from "googleapis";
import dotenv from "dotenv";
import { Readable } from "stream";

dotenv.config();

const upload = multer({ storage: multer.memoryStorage() });

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.set('trust proxy', true);

  app.use(express.json());

  // Google OAuth Config
  const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
  const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
  const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`;
  const REDIRECT_URI = `${APP_URL}/auth/google/callback`;

  const oauth2Client = new google.auth.OAuth2(
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    REDIRECT_URI
  );

  // API Routes
  app.get("/api/auth/google/url", (req, res) => {
    if (!GOOGLE_CLIENT_ID) {
      return res.status(500).json({ error: "GOOGLE_CLIENT_ID not configured" });
    }

    // Use the reliable APP_URL from environment variables
    const dynamicRedirectUri = `${APP_URL}/auth/google/callback`;

    const client = new google.auth.OAuth2(
      GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET,
      dynamicRedirectUri
    );

    const url = client.generateAuthUrl({
      access_type: "offline",
      scope: ["https://www.googleapis.com/auth/drive.file"],
      prompt: "consent"
    });
    res.json({ url });
  });

  app.get("/auth/google/callback", async (req, res) => {
    const { code } = req.query;
    if (!code) return res.status(400).send("No code provided");

    try {
      const dynamicRedirectUri = `${APP_URL}/auth/google/callback`;

      const client = new google.auth.OAuth2(
        GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET,
        dynamicRedirectUri
      );

      const { tokens } = await client.getToken(code as string);
      
      res.send(`
        <html>
          <body>
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'GOOGLE_AUTH_SUCCESS', tokens: ${JSON.stringify(tokens)} }, '*');
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
            <p>Authentication successful. This window should close automatically.</p>
          </body>
        </html>
      `);
    } catch (error: any) {
      console.error("Google Token Error:", error.message);
      res.status(500).send("Failed to exchange token");
    }
  });

  app.post("/api/drive/upload", upload.single("file"), async (req, res) => {
    const { tokens, folderId, fileName } = req.body;
    const file = req.file;

    if (!tokens || !file || !folderId) {
      return res.status(400).json({ error: "Missing tokens, file, or folderId" });
    }

    try {
      const auth = new google.auth.OAuth2();
      auth.setCredentials(JSON.parse(tokens));
      const drive = google.drive({ version: "v3", auth });

      const fileMetadata = {
        name: fileName || file.originalname,
        parents: [folderId],
      };

      const media = {
        mimeType: file.mimetype,
        body: Readable.from(file.buffer),
      };

      const response = await drive.files.create({
        requestBody: fileMetadata,
        media: media,
        fields: "id, webViewLink",
      });

      res.json({ id: response.data.id, link: response.data.webViewLink });
    } catch (error: any) {
      console.error("Google Drive Upload Error:", error.message);
      res.status(500).json({ error: "Failed to upload to Google Drive" });
    }
  });

  app.post("/api/drive/check-permission", async (req, res) => {
    const { tokens, folderId } = req.body;
    if (!tokens || !folderId) {
      return res.status(400).json({ error: "Missing tokens or folderId" });
    }

    try {
      const auth = new google.auth.OAuth2();
      auth.setCredentials(JSON.parse(tokens));
      const drive = google.drive({ version: "v3", auth });

      // Try to create a tiny temporary file to test write permission
      const testFile = await drive.files.create({
        requestBody: {
          name: "permission_test_delete_me.txt",
          parents: [folderId],
          mimeType: "text/plain",
        },
        media: {
          mimeType: "text/plain",
          body: "test",
        },
        fields: "id",
      });

      // If successful, delete it immediately
      if (testFile.data.id) {
        await drive.files.delete({ fileId: testFile.data.id });
      }

      res.json({ status: "ok", message: "Write permission verified" });
    } catch (error: any) {
      console.error("Permission Check Error:", error.message);
      res.status(500).json({ error: error.message || "Failed to verify permission" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
