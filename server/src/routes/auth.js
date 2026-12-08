import express from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db/database.js';
import { generateToken, verifyAuth, requireRole } from '../middleware/authMiddleware.js';

const router = express.Router();

/**
 * Login throttle. A 4-digit PIN is only 10,000 combinations, which is a few
 * seconds of scripted guessing against an unthrottled endpoint.
 *
 * In-memory on purpose: this is a single-process shop server. The platform
 * rebuild uses Redis so the limit survives a restart and spans processes.
 */
const attempts = new Map(); // key -> { count, firstAt }
const WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function throttle(req, res, next) {
  const key = `${req.ip}:${req.path}`;
  const now = Date.now();
  const rec = attempts.get(key);

  if (rec && now - rec.firstAt > WINDOW_MS) attempts.delete(key);
  const current = attempts.get(key);

  if (current && current.count >= MAX_ATTEMPTS) {
    const waitSec = Math.ceil((WINDOW_MS - (now - current.firstAt)) / 1000);
    return res.status(429).json({
      error: `Too many sign-in attempts. Try again in ${waitSec} seconds.`,
    });
  }

  // Counted on the way in; cleared below when the attempt succeeds.
  if (current) current.count += 1;
  else attempts.set(key, { count: 1, firstAt: now });

  res.locals.clearThrottle = () => attempts.delete(key);
  next();
}

// Standard Username + Password Login
router.post('/login', throttle, (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(username.trim().toLowerCase());
  if (!user) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  const isMatch = bcrypt.compareSync(password, user.password_hash);
  if (!isMatch) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  res.locals.clearThrottle?.();
  const token = generateToken(user);
  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
    }
  });
});

// Fast PIN-based login (Great for POS cash counter handover)
router.post('/pin-login', throttle, (req, res) => {
  const { pin } = req.body;
  if (!pin) {
    return res.status(400).json({ error: 'PIN is required.' });
  }

  // PINs are not unique and every user created without one gets the same default
  // ('0000'), so a lookup that took the FIRST match logged you in as an arbitrary
  // user — silently, and possibly with more privilege than your own account.
  // Refuse an ambiguous PIN rather than guess which person it belongs to.
  const matches = db
    .prepare('SELECT * FROM users WHERE pin = ? AND active = 1')
    .all(pin.trim());

  if (matches.length === 0) {
    return res.status(401).json({ error: 'Invalid PIN.' });
  }
  if (matches.length > 1) {
    return res.status(409).json({
      error:
        'This PIN is shared by more than one user, so it cannot identify you. ' +
        'Ask an administrator to give each person a unique PIN, or sign in with a password.',
    });
  }

  const user = matches[0];

  res.locals.clearThrottle?.();
  const token = generateToken(user);
  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
    }
  });
});

// Get Current Logged-in User Profile
router.get('/me', verifyAuth, (req, res) => {
  const user = db.prepare('SELECT id, username, full_name, role, active, created_at FROM users WHERE id = ?').get(req.user.id);
  if (!user) {
    return res.status(404).json({ error: 'User not found.' });
  }
  res.json({ user });
});

// List All Users (Admin / Manager)
router.get('/users', verifyAuth, requireRole('admin', 'manager'), (req, res) => {
  const users = db.prepare('SELECT id, username, full_name, role, pin, active, created_at FROM users ORDER BY created_at DESC').all();
  res.json({ users });
});

// Create New User (Admin only)
router.post('/users', verifyAuth, requireRole('admin'), (req, res) => {
  const { username, password, full_name, role, pin } = req.body;
  if (!username || !password || !full_name) {
    return res.status(400).json({ error: 'Username, password, and full name are required.' });
  }

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username.trim().toLowerCase());
  if (existing) {
    return res.status(400).json({ error: 'Username is already taken.' });
  }

  const hash = bcrypt.hashSync(password, 10);
  const userRole = ['admin', 'manager', 'cashier'].includes(role) ? role : 'cashier';
  const userPin = pin && pin.length >= 4 ? pin.trim() : '0000';

  // A PIN must identify exactly one person, or PIN sign-in cannot say who you are.
  const pinTaken = db.prepare('SELECT id FROM users WHERE pin = ?').get(userPin);
  if (pinTaken) {
    return res.status(400).json({
      error: `PIN ${userPin} is already in use. Give this person a different PIN.`,
    });
  }

  const info = db.prepare(`
    INSERT INTO users (username, password_hash, full_name, role, pin, active)
    VALUES (?, ?, ?, ?, ?, 1)
  `).run(username.trim().toLowerCase(), hash, full_name.trim(), userRole, userPin);

  res.status(201).json({
    message: 'User created successfully.',
    user: {
      id: info.lastInsertRowid,
      username: username.trim().toLowerCase(),
      full_name: full_name.trim(),
      role: userRole,
      pin: userPin
    }
  });
});

// Update User (Admin only)
router.put('/users/:id', verifyAuth, requireRole('admin'), (req, res) => {
  const { id } = req.params;
  const { full_name, role, pin, password, active } = req.body;

  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: 'User not found.' });
  }

  let hash = existing.password_hash;
  if (password && password.trim().length > 0) {
    hash = bcrypt.hashSync(password.trim(), 10);
  }

  const updatedRole = role || existing.role;
  const updatedPin = pin ? pin.trim() : existing.pin;

  if (updatedPin !== existing.pin) {
    const pinTaken = db.prepare('SELECT id FROM users WHERE pin = ? AND id != ?').get(updatedPin, id);
    if (pinTaken) {
      return res.status(400).json({
        error: `PIN ${updatedPin} is already in use by another user.`,
      });
    }
  }
  const updatedName = full_name || existing.full_name;
  const updatedActive = active !== undefined ? (active ? 1 : 0) : existing.active;

  db.prepare(`
    UPDATE users 
    SET full_name = ?, role = ?, pin = ?, password_hash = ?, active = ?
    WHERE id = ?
  `).run(updatedName, updatedRole, updatedPin, hash, updatedActive, id);

  res.json({ message: 'User updated successfully.' });
});

// Delete User (Admin only)
router.delete('/users/:id', verifyAuth, requireRole('admin'), (req, res) => {
  const { id } = req.params;
  if (Number(id) === req.user.id) {
    return res.status(400).json({ error: 'Cannot delete your own active account.' });
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ message: 'User deleted successfully.' });
});

export default router;
