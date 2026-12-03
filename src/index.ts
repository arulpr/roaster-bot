import 'dotenv/config';
import express, { Request, Response } from 'express';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { CopilotClient } from '@github/copilot-sdk';

// Extend Express Request type properly
declare global {
  namespace Express {
    interface Request {
      rawBody?: string;
    }
  }
}

const app = express();
const port = process.env.PORT || 3000;

// Validate required environment variables
const requiredEnvVars = ['OPENAI_API_KEY', 'GITHUB_SECRET'];
for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    console.error(`Missing required environment variable: ${envVar}`);
    process.exit(1);
  }
}

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
});

// Apply helmet for security headers
app.use(helmet());

// Enforce HTTPS in production
app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'production' && req.header('x-forwarded-proto') !== 'https') {
    return res.redirect(`https://${req.header('host')}${req.url}`);
  }
  next();
});

app.use(express.json({
  verify: (req: any, res, buf) => {
    req.rawBody = buf.toString();
  },
  limit: '1mb' // Limit payload size to prevent DoS
}));

app.get('/', (req, res) => {
  res.send(`
    <html>
      <body style="background: #1a1a1a; color: #ff4444; font-family: sans-serif;">
        <h1>🔥 Roaster Bot</h1>
        <p>Your friendly neighborhood code roaster.</p>
      </body>
    </html>
  `);
});

app.post('/webhook', limiter, async (req: Request, res: Response) => {
  try {
    // Constant-time comparison for HMAC signature verification (prevents timing attacks)
    const signature = req.headers['x-github-hook-id'] as string;
    const secret = process.env.GITHUB_SECRET;

    if (!signature || !secret) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const hash = crypto.createHmac('sha256', secret).update(req.rawBody || '').digest('hex');
    
    // Use timingSafeEqual to prevent timing-based attacks
    const signatureBuf = Buffer.from(signature);
    const hashBuf = Buffer.from(hash);
    
    if (signatureBuf.length !== hashBuf.length || !crypto.timingSafeEqual(signatureBuf, hashBuf)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    // Input validation
    if (!req.body || typeof req.body !== 'object') {
      res.status(400).json({ error: 'Invalid request payload' });
      return;
    }

    // Validate required webhook fields
    const { action, pull_request } = req.body;
    if (!action || !pull_request) {
      res.status(400).json({ error: 'Missing required webhook fields' });
      return;
    }

    if (action !== 'opened' && action !== 'synchronize') {
      res.status(200).json({ message: 'Event ignored' });
      return;
    }

    const client = new CopilotClient();
    const response = await client.getCompletions({
      prompt: pull_request.body || '',
      max_tokens: 100,
    });

    console.log('Copilot response:', response);
    res.json({ success: true, roast: response });
  } catch (error) {
    console.error('Webhook error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
