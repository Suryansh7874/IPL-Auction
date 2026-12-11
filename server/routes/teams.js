
const express = require('express');
const mongoose = require('mongoose');
const Team = require('../models/Team');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/teams
// Get every team with its squad
router.get('/', requireAuth, async (req, res) => {
  try {
    const teams = await Team.find().populate(
      'squad',
      'name role nationality overall soldPrice batting bowling fielding experience'
    );

    res.json(teams);
  } catch (error) {
    console.error('Fetch teams error:', error);
    res.status(500).json({ message: 'Failed to fetch teams' });
  }
});

// PATCH /api/teams/:id/disqualification
// Admin can disqualify or reinstate a team
router.patch('/:id/disqualification', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { action, reason } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid team ID' });
    }

    if (!['disqualify', 'reinstate'].includes(action)) {
      return res.status(400).json({
        message: 'Action must be disqualify or reinstate',
      });
    }

    const team = await Team.findById(id);

    if (!team) {
      return res.status(404).json({ message: 'Team not found' });
    }

    if (action === 'disqualify') {
      const cleanReason = typeof reason === 'string' ? reason.trim() : '';

      if (!cleanReason) {
        return res.status(400).json({
          message: 'A reason is required to disqualify a team',
        });
      }

      if (team.status === 'disqualified') {
        return res.status(409).json({
          message: 'Team is already disqualified',
        });
      }

      team.status = 'disqualified';
      team.disqualificationReason = cleanReason;
      team.disqualifiedAt = new Date();
      team.disqualifiedBy = req.user._id || req.user.id || null;
    }

    if (action === 'reinstate') {
      if (team.status !== 'disqualified') {
        return res.status(409).json({
          message: 'Team is not disqualified',
        });
      }

      team.status = 'active';
      team.disqualificationReason = '';
      team.disqualifiedAt = null;
      team.disqualifiedBy = null;
    }

    await team.save();

    res.json({
      message:
        action === 'disqualify'
          ? 'Team disqualified successfully'
          : 'Team reinstated successfully',
      team,
    });
  } catch (error) {
    console.error('Team disqualification error:', error);
    res.status(500).json({
      message: 'Failed to update team status',
    });
  }
});

module.exports = router;
