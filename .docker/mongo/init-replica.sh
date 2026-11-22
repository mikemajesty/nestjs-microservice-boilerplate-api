#!/bin/sh
set -eu

MONGO_HOST="nestjs-microservice-primary:27017"
ADMIN_USER="admin"
ADMIN_PASS="${MONGO_ADMIN_PASSWORD:-admin123}"
MAX_ATTEMPTS=30

# ---------------------------------------------------------------------------
# 1) Wait for primary to answer ping (no fixed sleep)
# ---------------------------------------------------------------------------
echo "⏳ Waiting for primary to answer ping..."
attempt=0
until mongosh --host "$MONGO_HOST" \
  --username "$ADMIN_USER" --password "$ADMIN_PASS" \
  --authenticationDatabase admin --quiet \
  --eval 'db.adminCommand("ping")' >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge "$MAX_ATTEMPTS" ]; then
    echo "❌ Primary did not answer after ${MAX_ATTEMPTS} attempts"
    exit 1
  fi
  echo "⏳ attempt ${attempt}/${MAX_ATTEMPTS}..."
  sleep 2
done
echo "✅ Primary answered ping"

# ---------------------------------------------------------------------------
# 2) Initiate the replica set (idempotent: only if not already in rs0)
# ---------------------------------------------------------------------------
echo "⚙️ Checking replica set..."
if mongosh --host "$MONGO_HOST" \
  --username "$ADMIN_USER" --password "$ADMIN_PASS" \
  --authenticationDatabase admin --quiet \
  --eval 'if (db.hello().setName === "rs0") { quit(0) } else { quit(1) }'; then
  echo "✅ Replica set rs0 already configured"
else
  echo "⚙️ Initiating replica set rs0..."
  mongosh --host "$MONGO_HOST" \
    --username "$ADMIN_USER" --password "$ADMIN_PASS" \
    --authenticationDatabase admin --quiet \
    --eval '
      rs.initiate({
        _id: "rs0",
        members: [
          { _id: 0, host: "nestjs-microservice-primary:27017",   priority: 3 },
          { _id: 1, host: "nestjs-microservice-secondary:27017", priority: 2 },
          { _id: 2, host: "nestjs-microservice-tertiary:27017",  priority: 1 }
        ]
      })
    '
fi

# ---------------------------------------------------------------------------
# 3) Wait for primary election (isWritablePrimary)
# ---------------------------------------------------------------------------
echo "⏳ Waiting for primary election..."
attempt=0
until mongosh --host "$MONGO_HOST" \
  --username "$ADMIN_USER" --password "$ADMIN_PASS" \
  --authenticationDatabase admin --quiet \
  --eval 'if (db.hello().isWritablePrimary) { quit(0) } else { quit(1) }'; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge "$MAX_ATTEMPTS" ]; then
    echo "❌ Primary was not elected after ${MAX_ATTEMPTS} attempts"
    exit 1
  fi
  echo "⏳ attempt ${attempt}/${MAX_ATTEMPTS}..."
  sleep 2
done
echo "✅ Primary elected"

# ---------------------------------------------------------------------------
# 4) Ensure admin user exists (idempotent)
# ---------------------------------------------------------------------------
echo "👤 Ensuring admin user exists..."
mongosh --host "$MONGO_HOST" \
  --username "$ADMIN_USER" --password "$ADMIN_PASS" \
  --authenticationDatabase admin --quiet \
  --eval "
    try {
      db.getSiblingDB('admin').createUser({
        user: 'admin',
        pwd: '${ADMIN_PASS}',
        roles: [
          { role: 'root',         db: 'admin' },
          { role: 'clusterAdmin', db: 'admin' }
        ]
      });
      print('✅ admin created');
    } catch (e) {
      if (e.code === 51003 || /already exists/.test(e.message)) {
        print('✅ admin already exists');
      } else {
        throw e;
      }
    }
  "

echo "🎉 ReplicaSet ready"
exit 0