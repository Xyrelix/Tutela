-- Keyed hash of a guardian user's Telegram chat id; the chat id itself stays in the T3 enclave.
ALTER TABLE "User" ADD COLUMN "telegramChatKey" TEXT;
CREATE UNIQUE INDEX "User_telegramChatKey_key" ON "User"("telegramChatKey");
