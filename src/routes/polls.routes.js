import { Router } from 'express';
import { adminRepository } from '../repositories/admin.repository.js';
import { fieldExecutiveRepository } from '../repositories/fieldExecutive.repository.js';
import { createAuthenticateActor, createAuthenticateAdmin } from '../middleware/auth.js';

const MAX_POLLS = 500;
const MAX_OPTIONS = 20;
const MAX_QUESTION_LENGTH = 300;
const MAX_OPTION_LENGTH = 120;

function toPublicPoll(poll) {
  return {
    id: poll.id,
    question: poll.question,
    options: poll.options,
    createdAt: poll.createdAt,
  };
}

export function createPollsRouter(
  adminRepo = adminRepository,
  fieldExecRepo = fieldExecutiveRepository
) {
  const router = Router();
  const authenticateActor = createAuthenticateActor(adminRepo, fieldExecRepo);
  const authenticateAdmin = createAuthenticateAdmin(adminRepo);

  /**
   * In-memory starter store for polls. Replace with a database layer when ready.
   */
  const polls = [
    {
      id: '1',
      question: 'Which feature should we prioritize next?',
      options: [
        { id: 'opt-1', label: 'Real-time results', votes: 0 },
        { id: 'opt-2', label: 'Anonymous voting', votes: 0 },
      ],
      votedActors: new Set(),
      createdAt: new Date().toISOString(),
    },
  ];

  let nextPollId = 2;

  /**
   * @openapi
   * /api/polls:
   *   get:
   *     summary: List all polls
   *     tags: [Polls]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: List of polls
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/Poll'
   *       401:
   *         description: Unauthorized
   */
  router.get('/', authenticateActor, (_req, res) => {
    res.json(polls.map(toPublicPoll));
  });

  /**
   * @openapi
   * /api/polls/{id}:
   *   get:
   *     summary: Get a poll by ID
   *     tags: [Polls]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *         description: Poll ID
   *     responses:
   *       200:
   *         description: Poll details
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Poll'
   *       401:
   *         description: Unauthorized
   *       404:
   *         description: Poll not found
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   */
  router.get('/:id', authenticateActor, (req, res) => {
    const poll = polls.find((item) => item.id === req.params.id);
    if (!poll) {
      return res.status(404).json({ error: 'Poll not found' });
    }
    return res.json(toPublicPoll(poll));
  });

  /**
   * @openapi
   * /api/polls:
   *   post:
   *     summary: Create a new poll (Admin only)
   *     tags: [Polls]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/CreatePollRequest'
   *     responses:
   *       201:
   *         description: Poll created
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Poll'
   *       400:
   *         description: Invalid request payload
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   *       401:
   *         description: Unauthorized
   */
  router.post('/', authenticateAdmin, (req, res) => {
    if (polls.length >= MAX_POLLS) {
      return res.status(400).json({ error: 'Maximum in-memory poll limit reached' });
    }

    const { question, options } = req.body ?? {};
    const trimmedQuestion = typeof question === 'string' ? question.trim() : '';
    const cleanOptions = Array.isArray(options)
      ? options
          .filter((opt) => typeof opt === 'string' && opt.trim().length > 0)
          .map((opt) => opt.trim())
      : [];

    if (!trimmedQuestion || trimmedQuestion.length > MAX_QUESTION_LENGTH || cleanOptions.length < 2) {
      return res.status(400).json({
        error: 'A non-empty question and at least two non-empty options are required',
      });
    }

    if (
      cleanOptions.length > MAX_OPTIONS ||
      cleanOptions.some((opt) => opt.length > MAX_OPTION_LENGTH)
    ) {
      return res.status(400).json({
        error: `At most ${MAX_OPTIONS} options are allowed, each up to ${MAX_OPTION_LENGTH} characters`,
      });
    }

    const poll = {
      id: String(nextPollId++),
      question: trimmedQuestion,
      options: cleanOptions.map((label, index) => ({
        id: `opt-${index + 1}`,
        label,
        votes: 0,
      })),
      votedActors: new Set(),
      createdAt: new Date().toISOString(),
    };

    polls.push(poll);
    return res.status(201).json(toPublicPoll(poll));
  });

  /**
   * @openapi
   * /api/polls/{id}/vote:
   *   post:
   *     summary: Cast a vote for a poll option (once per authenticated actor)
   *     tags: [Polls]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *         description: Poll ID
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/VoteRequest'
   *     responses:
   *       200:
   *         description: Updated poll with incremented vote count
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Poll'
   *       400:
   *         description: Invalid optionId
   *       401:
   *         description: Unauthorized
   *       404:
   *         description: Poll not found
   *       409:
   *         description: Actor has already voted on this poll
   */
  router.post('/:id/vote', authenticateActor, (req, res) => {
    const poll = polls.find((item) => item.id === req.params.id);
    if (!poll) {
      return res.status(404).json({ error: 'Poll not found' });
    }

    const actorKey = `${req.actor.type}:${req.actor.user.id}`;
    if (poll.votedActors.has(actorKey)) {
      return res.status(409).json({ error: 'You have already voted on this poll' });
    }

    const { optionId } = req.body ?? {};
    const option = poll.options.find((opt) => opt.id === optionId);
    if (!option) {
      return res.status(400).json({ error: 'Invalid optionId for this poll' });
    }

    poll.votedActors.add(actorKey);
    option.votes += 1;
    return res.json(toPublicPoll(poll));
  });

  return router;
}

export default createPollsRouter();
