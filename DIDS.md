# Tutela × Terminal 3: DIDs (testnet)

Listed Dec 24, 2026 (updated 15:05 UTC), from Terminal 3's member list for the Tutela organisation. DIDs only: no names, emails or chat IDs.

## Build DIDs
| Role | DID |
|---|---|
| Tenant (developer account, org admin; owns the `guardian` contract and pays its credits) | `did:t3n:189e2506f49fd4eaeb79bae2e71b86d61814bf8d` |
| Organisation "Tutela" | `did:t3n:8355f49e3d185e361f92cb47f019f9105ec86900` |
| Agent "Tutela Guardian" (sends the enclave alerts) | `did:t3n:d99f25dd82c371cf44c1ed69de494c007f23454e` |

Guardian contract: `z:189e2506f49fd4eaeb79bae2e71b86d61814bf8d:guardian`

## User DIDs (members of the Tutela org)
Each guardian sign-up gets its own DID and joins the org. Live usage: https://tutela-guard.vercel.app/guardian

1. `did:t3n:0d7a9d637c9f4532f2b5e58ae4c6cdbf823ec01e`
2. `did:t3n:0ea6af3b4a44d2a685db1f2d2f2f8025a7ed186a`
3. `did:t3n:2c33607af3928279bd296e73235549231d4736f6` (has received enclave alerts on their own DID)
4. `did:t3n:32b204287d38c0c86cc167ddda484c9790502237` (my test account)
5. `did:t3n:32b941f0194ca11b6e609889d80ffb87d4661ffa`
6. `did:t3n:3addc11b33a85377b63143b7d79f9a3708e74e43`
7. `did:t3n:3ce37525f4019de625bb2bb79fdc033f244c1a57` (test: signed up from my own Telegram with someone else's email)
8. `did:t3n:43bcf7051ebe3e8bcdd05783e1bcafde34558099`
9. `did:t3n:44ed8e89f894a3b9e2ef0c98225cb763fcd7dddd`
10. `did:t3n:4a701b686ecada24e1ba7638f1ac579206beceaf`
11. `did:t3n:4d8b66e7e2f0241277a577a155868af563f6fb70`
12. `did:t3n:58662de8b1d0deebdf590d29740ffa98fbd5e7ce`
13. `did:t3n:6a15a8a2c09fcf5a46d24c026a47e3410660218a`
14. `did:t3n:76ef5891affe9a9ab24600ae9a6ad5cf45d230a2`
15. `did:t3n:861af158bef1e3055e7d64df4db26a3e99842b55`
16. `did:t3n:8afafbd6eb064d6bc8f4d88af61c8dd8235ef5c2`
17. `did:t3n:9b89d4b0bf978e080664434f653e1836285a10ec`
18. `did:t3n:a778b3e3394f5764d18445f8a4356c9d1ade4289`
19. `did:t3n:aedb342aca28612cefdd74a80dcf15c5ee735cd7`
20. `did:t3n:d2413b64927d83f3ee5569b49b0720fda78f061c`
21. `did:t3n:d8e02405dfb254d501b9d31f1d13dc9ed58e6fae`
22. `did:t3n:de26cbe276ba29817b79992a4df35625980b0db3`
23. `did:t3n:dfa35e76ff3ae3da9b3c7c1041f08e75c822f23a` (my test account)
24. `did:t3n:e4ec58389588c008e7bdf913f836196cabd588b2`
25. `did:t3n:e8bf3ea97cdac0eb21d12741db4f7fbc2d321148`
26. `did:t3n:e929b96f06c773baa87851c6b334ec11253e32a2`
27. `did:t3n:eee077fb73d96044a029b62bc99f30c84c5de8ef`
28. `did:t3n:ef2e5d15870439069640c419a98f4b18b2d80fe4`

Three of the 28 are my own tests, so 25 are other people:
- `did:t3n:dfa35e76ff3ae3da9b3c7c1041f08e75c822f23a`: test sign-up with a second email (Dec 6)
- `did:t3n:32b204287d38c0c86cc167ddda484c9790502237`: early test enrollment (Dec 7)
- `did:t3n:3ce37525f4019de625bb2bb79fdc033f244c1a57`: signed up from my own Telegram chat with someone else's email (Dec 24), so its chat is mine

Alerts sent from the enclave (T3 activity log, Dec 6 to Dec 24): one other user (`2c33607a…`) has received them on their own DID. The rest went to my test accounts and my developer DID while I tested.
