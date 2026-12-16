const mongoose = require('mongoose');
const { ObjectId, Mixed } = mongoose.Schema.Types;

const score = { runs: Number, wkts: Number, overs: String };

const matchSchema = new mongoose.Schema(
  {
    teamA: { type: ObjectId, ref: 'Team' },
    teamB: { type: ObjectId, ref: 'Team' },
    tournament: { type: ObjectId, ref: 'Tournament', default: null },
    stage: { type: String, default: 'friendly' },
    status: {
      type: String,
      enum: [
        'waiting_for_opening_players',
        'waiting_for_next_batter',
        'waiting_for_next_bowler',
        'live',
        'autoplay',
        'paused',
        'innings_break',
        'completed',
        'admin_ended',
      ],
      default: 'completed',
    },
    autoplayActive: { type: Boolean, default: false },
    endedByAdmin: { type: Boolean, default: false },
    representatives: {
      teamA: {
        userId: { type: ObjectId, ref: 'User', default: null },
        username: { type: String, default: null },
      },
      teamB: {
        userId: { type: ObjectId, ref: 'User', default: null },
        username: { type: String, default: null },
      },
    },
    tossWinner: { type: ObjectId, ref: 'Team', default: null },
    tossDecision: { type: String, enum: ['bat', 'bowl', null], default: null },
    currentInnings: { type: Number, default: 1 },
    totalOvers: { type: Number, default: 20, min: 1, max: 20 },
    target: { type: Number, default: null },
    batFirst: String, // 'A' or 'B'
    scoreA: score,
    scoreB: score,
    winner: { type: ObjectId, ref: 'Team' },
    summary: String,
    potm: String,
    ratings: Mixed,
    engineState: { type: Mixed, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Match', matchSchema);