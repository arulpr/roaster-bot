import 'dotenv/config';
import express, { Request, Response } from 'express';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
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

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(express.json({
  verify: (req: any, res, buf) => {
    req.rawBody = buf.toString();
  }
}));

// Global error handler for uncaught promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  process.exit(1);
});

app.get('/', (req, res) => {
  res.send(`
    <html>
      <body style="background: #1a1a1a; color: #ff4444; font-family: sans-serif;">
        <h1>🔥 Roaster Bot 🔥</h1>
        <p>Ready to roast pull requests!</p>
      </body>
    </html>
  `);
});

app.post('/api/webhook/github', async (req, res) => {
  try {
    const signature = req.headers['x-hub-signature-256'] as string;
    const payload = req.rawBody || JSON.stringify(req.body);
    const secret = process.env.GITHUB_WEBHOOK_SECRET || '';
    
    // Validate signature
    if (!signature || !secret) {
      res.status(401).send('Unauthorized');
      return;
    }

    const hash = 'sha256=' + crypto.createHmac('sha256', secret).update(payload).digest('hex');

    if (!crypto.timingSafeEqual(hash, signature)) {
      res.status(401).send('Unauthorized');
      return;
    }

    const body = req.body as any;
    if (body.action !== 'opened') {
      res.status(200).send('OK');
      return;
    }

    // Process pull request with error handling
    await generateRoastComments(body);
    res.status(200).send('OK');
  } catch (error) {
    console.error('Webhook processing error:', error instanceof Error ? error.message : 'Unknown error');
    if (!res.headersSent) {
      res.status(500).send('Internal server error');
    }
  }
});

async function generateRoastComments(body: any) {
  try {
    const owner = body.repository?.owner?.login;
    const repo = body.repository?.name;
    const prNumber = body.number;
    const title = body.pull_request?.title || '';

    if (!owner || !repo || !prNumber) {
      console.error('Missing required PR information');
      return;
    }

    // Initialize clients with error handling
    const copilotClient = new CopilotClient();
    
    // Generate roast with timeout
    const roastPromise = copilotClient.prompt(
      `Create a funny, lighthearted roast comment about this PR title for GitHub: "${title}". Keep it under 100 words and make it funny but not mean-spirited.`
    );

    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Roast generation timeout')), 10000)
    );

    const response = await Promise.race([roastPromise, timeoutPromise]);
    
    console.log(`Generated roast for PR #${prNumber} in ${owner}/${repo}`);
  } catch (error) {
    if (error instanceof Error) {
      console.error('Error generating roast:', error.message);
    } else {
      console.error('Error generating roast:', error);
    }
    throw error;
  }
}

// Graceful shutdown handler
const server = app.listen(port, () => {
  console.log(`Roaster Bot listening on port ${port}`);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

// Set timeout for socket connections to prevent resource leaks
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
