-- Guardian users can sign up from Telegram without a wallet.
ALTER TABLE "User" ALTER COLUMN "walletAddress" DROP NOT NULL;

-- Their Terminal 3 identity, set once they enroll in guardian mode.
ALTER TABLE "User" ADD COLUMN "t3Did" TEXT;
CREATE UNIQUE INDEX "User_t3Did_key" ON "User"("t3Did");
