# ADR-015 — Password guessing is throttled per account, in the database, and never permanently

**Context.** Sign-in had no rate limit of any kind. Measured against a real account:
**25 wrong passwords accepted in 1.3 seconds**, with the correct password still
working afterwards. Phone numbers are the usernames here and are not secret, so an
attacker starts already knowing half the credential.

**Options.**
(a) Per-IP throttling only.
(b) Per-account counters held in the API process's memory.
(c) Per-account counters in Postgres, with an escalating delay that expires.
(d) A CAPTCHA after N failures.

**Choice.** (c). Five free attempts, then a lock that doubles from one minute and
caps at fifteen, forgotten after an hour without a failure.

**Why.** (a) alone is close to useless against anyone with more than one address,
and it punishes a whole shop behind one connection. (b) resets on every deploy —
frequent — and is not shared once there is a second API instance, so guesses could
simply be spread across them; a limit an attacker can reset is decoration. (d) adds
a third-party dependency and a hard step for exactly the users least able to handle
it, on phones, in a hurry, at a counter.

Two details are deliberate:

**The lock is checked before the password is verified.** Verifying first would let
an attacker keep testing passwords against a locked account and read the answer from
how long scrypt took to say no.

**The lock always expires, and it caps.** A permanent lockout hands anybody who
knows a shop's phone number a way to shut it out of its own till by deliberately
guessing wrong. Against that, an attacker getting roughly five attempts per fifteen
minutes is a good trade.

**Cost if wrong.** The denial-of-service is reduced, not eliminated: someone can
still cost a shop a fifteen-minute wait at the sign-in screen. This is survivable
precisely because the app is offline-first — a till already signed in keeps billing
from its cache and never consults this path. If it becomes a real problem, the fix
is to lock the *attempt source* rather than the account, which needs the request
logging in task 30.

Five free attempts may prove too few for a shopkeeper who has genuinely forgotten;
the number is one constant, `FREE_ATTEMPTS`, and there is no password reset yet to
rescue them with. That is the more likely failure, and it is tracked.
