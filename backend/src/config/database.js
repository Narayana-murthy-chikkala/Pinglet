const path = require('node:path')
const dotenv = require('dotenv')
const { PrismaPg } = require('@prisma/adapter-pg')
const { PrismaClient } = require('@prisma/client')

dotenv.config({ path: path.resolve(__dirname, '../../.env') })

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required to initialize the database connection.')
}

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL })
const prisma = new PrismaClient({ adapter })

async function connectDatabase() {
  try {
    await prisma.$connect()
  } catch {
    console.error('Database connection failed. Check PostgreSQL availability and DATABASE_URL configuration.')
    throw new Error('Unable to connect to the database.')
  }
}

async function disconnectDatabase() {
  await prisma.$disconnect()
}

module.exports = { prisma, connectDatabase, disconnectDatabase }
