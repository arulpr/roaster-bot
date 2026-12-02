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

app.get('/', (req, res) => {
  res.send(`
    <html>
      <body style="background: #1a1a1a; color: #ff4444; font-family: sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0;">
        <div style="text-align: center;">
          <h1>🔥 Roaster Bot</h1>
          <p>Waiting for GitHub webhooks...</p>
        </div>
      </body>
    </html>
  `);
});

// Webhook signature verification
function verifyWebhookSignature(payload: string, signature: string): boolean {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) {
    console.error('GITHUB_WEBHOOK_SECRET not configured');
    return false;
  }
  const hash = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const expectedSignature = `sha256=${hash}`;
  return crypto.timingSafeEqual(expectedSignature, signature);
}

// Validate request body structure
function isValidWebhookPayload(body: any): boolean {
  if (!body || typeof body !== 'object') {
    return false;
  }
  if (!body.action || !body.pull_request) {
    return false;
  }
  if (typeof body.pull_request !== 'object' || !body.pull_request.number) {
    return false;
  }
  return true;
}

app.post('/webhook', limiter, async (req: Request, res: Response) => {
  try {
    // Verify webhook signature
    const signature = req.headers['x-hub-signature-256'];
    if (!signature || typeof signature !== 'string') {
      console.warn('Missing or invalid signature header');
      res.status(401).json({ error: 'Unauthorized: missing signature' });
      return;
    }

    if (!req.rawBody) {
      console.error('Raw body not available for signature verification');
      res.status(400).json({ error: 'Invalid request format' });
      return;
    }

    if (!verifyWebhookSignature(req.rawBody, signature)) {
      console.warn('Invalid webhook signature');
      res.status(401).json({ error: 'Unauthorized: invalid signature' });
      return;
    }

    // Validate payload structure
    if (!isValidWebhookPayload(req.body)) {
      console.warn('Invalid webhook payload structure');
      res.status(400).json({ error: 'Invalid payload structure' });
      return;
    }

    const { action, pull_request, repository } = req.body;

    // Only process opened or synchronize actions
    if (!['opened', 'synchronize'].includes(action)) {
      res.status(200).json({ message: 'Event ignored' });
      return;
    }

    // Extract PR details with validation
    const prNumber = pull_request?.number;
    const prBody = pull_request?.body || '';
    const owner = repository?.owner?.login;
    const repo = repository?.name;

    if (!prNumber || !owner || !repo) {
      console.error('Missing required PR details');
      res.status(400).json({ error: 'Missing PR details' });
      return;
    }

    // Initialize Copilot client
    const token = process.env.GITHUB_TOKEN;
    if (!token) {
      console.error('GITHUB_TOKEN not configured');
      res.status(500).json({ error: 'Server configuration error' });
      return;
    }

    const client = new CopilotClient({
      token: token,
    });

    // Check for roast command
    if (!prBody.includes('@roaster-bot roast')) {
      res.status(200).json({ message: 'No roast command found' });
      return;
    }

    // Get PR diff
    let diff: string;
    try {
      const diffResponse = await client.getRepositoryReference({
        owner: owner,
        repo: repo,
        ref: `pull/${prNumber}/merge`,
      });
      diff = JSON.stringify(diffResponse);
    } catch (error) {
      console.error('Failed to fetch PR diff:', error);
      res.status(500).json({ error: 'Failed to fetch PR details' });
      return;
    }

    // Generate roast using OpenAI
    let roastMessage: string;
    try {
      const { Configuration, OpenAIApi } = await import('openai');
      const configuration = new Configuration({
        apiKey: process.env.OPENAI_API_KEY,
      });
      const openai = new OpenAIApi(configuration);

      const response = await openai.createChatCompletion({
        model: 'gpt-3.5-turbo',
        messages: [
          {
            role: 'system',
            content: 'You are a code roaster. Provide witty, humorous but constructive feedback on code changes. Keep it brief (max 500 chars).',
          },
          {
            role: 'user',
            content: `Roast this PR diff:\n\n${diff}`,
          },
        ],
        max_tokens: 200,
      });

      roastMessage = response.data.choices[0]?.message?.content || 'Roast generation failed';
    } catch (error) {
      console.error('OpenAI API error:', error);
      res.status(500).json({ error: 'Failed to generate roast' });
      return;
    }

    // Post comment to PR
    try {
      await client.createIssueComment({
        owner: owner,
        repo: repo,
        issue_number: prNumber,
        body: `🔥 **Roast of PR #${prNumber}**\n\n${roastMessage}`,
      });
    } catch (error) {
      console.error('Failed to post roast comment:', error);
      res.status(500).json({ error: 'Failed to post comment' });
      return;
    }

    res.status(200).json({ message: 'Roast posted successfully', prNumber });
  } catch (error) {
    console.error('Unexpected error in webhook handler:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Graceful shutdown
let server: any = null;

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  if (server) {
    server.close(() => {
      console.log('Server closed');
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully...');
  if (server) {
    server.close(() => {
      console.log('Server closed');
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
});

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
  process.exit(1);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

server = app.listen(port, () => {
  console.log(`🔥 Roaster Bot listening on port ${port}`);
});
