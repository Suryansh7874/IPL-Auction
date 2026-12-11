
const mongoose = require('mongoose');
const { STARTING_PURSE } = require('../config');

const teamSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    unique: true,
  },

  shortName: {
    type: String,
    required: true,
  },

  purse: {
    type: Number,
    default: STARTING_PURSE,
  },

  squad: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Player',
  }],

  // Global disciplinary status
  status: {
    type: String,
    enum: ['active', 'disqualified'],
    default: 'active',
  },

  disqualificationReason: {
    type: String,
    default: '',
  },

  disqualifiedAt: {
    type: Date,
    default: null,
  },

  disqualifiedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
});

module.exports = mongoose.model('Team', teamSchema);