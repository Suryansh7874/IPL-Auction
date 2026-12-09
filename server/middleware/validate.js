/**
 * Express middleware that validates req.body against a Zod schema.
 */
function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const message = result.error.issues[0]?.message || 'Invalid request body';
      return res.status(400).json({ message });
    }
    req.body = result.data;
    next();
  };
}

module.exports = { validate };
