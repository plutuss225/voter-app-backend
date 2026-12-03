import { Router } from 'express';

const router = Router();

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
 *     responses:
 *       200:
 *         description: List of polls
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Poll'
 */
router.get('/', (_req, res) => {
  res.json(polls);
});

/**
 * @openapi
 * /api/polls/{id}:
 *   get:
 *     summary: Get a poll by ID
 *     tags: [Polls]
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
 *       404:
 *         description: Poll not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/:id', (req, res) => {
  const poll = polls.find((item) => item.id === req.params.id);
  if (!poll) {
    return res.status(404).json({ error: 'Poll not found' });
  }
  return res.json(poll);
});

/**
 * @openapi
 * /api/polls:
 *   post:
 *     summary: Create a new poll
 *     tags: [Polls]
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
 */
router.post('/', (req, res) => {
  const { question, options } = req.body ?? {};
  const trimmedQuestion = typeof question === 'string' ? question.trim() : '';
  const cleanOptions = Array.isArray(options)
    ? options
        .filter((opt) => typeof opt === 'string' && opt.trim().length > 0)
        .map((opt) => opt.trim())
    : [];

  if (!trimmedQuestion || cleanOptions.length < 2) {
    return res.status(400).json({
      error: 'A non-empty question and at least two non-empty options are required',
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
    createdAt: new Date().toISOString(),
  };

  polls.push(poll);
  return res.status(201).json(poll);
});

/**
 * @openapi
 * /api/polls/{id}/vote:
 *   post:
 *     summary: Cast a vote for a poll option
 *     tags: [Polls]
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
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       404:
 *         description: Poll not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post('/:id/vote', (req, res) => {
  const poll = polls.find((item) => item.id === req.params.id);
  if (!poll) {
    return res.status(404).json({ error: 'Poll not found' });
  }

  const { optionId } = req.body ?? {};
  const option = poll.options.find((opt) => opt.id === optionId);
  if (!option) {
    return res.status(400).json({ error: 'Invalid optionId for this poll' });
  }

  option.votes += 1;
  return res.json(poll);
});

export default router;
