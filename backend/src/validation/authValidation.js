const { z } = require('zod')

const registrationSchema = z.object({
  fullName: z.string().trim().min(1, 'Full name is required.').max(120, 'Full name must be 120 characters or fewer.'),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(320, 'Email must be 320 characters or fewer.'),
  password: z.string().min(8, 'Password must contain at least 8 characters.').refine(
    (password) => Buffer.byteLength(password, 'utf8') <= 72,
    'Password must not exceed 72 UTF-8 bytes.',
  ),
})

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(320),
  password: z.string().min(1, 'Password is required.').refine(
    (password) => Buffer.byteLength(password, 'utf8') <= 72,
    'Password must not exceed 72 UTF-8 bytes.',
  ),
  rememberMe: z.boolean().optional().default(false),
}).strict()

module.exports = { registrationSchema, loginSchema }
