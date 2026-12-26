/** Connecting to one of the room's databases from code: the shortest program that asks it something, in the languages people start with. */
import { DATABASES, type DatabaseKind } from "@codechatter/contracts";

export type Snippet = { id: string; label: string; install: string; code: string };

const env = (kind: DatabaseKind) => DATABASES[kind].env;

const NODE: Record<DatabaseKind, [install: string, code: string]> = {
  postgres: ["npm install pg", `import pg from "pg";\n\nconst db = new pg.Pool({ connectionString: process.env.${env("postgres")} });\nconst { rows } = await db.query("select now()");\nconsole.log(rows);\nawait db.end();`],
  mysql: ["npm install mysql2", `import mysql from "mysql2/promise";\n\nconst db = await mysql.createConnection(process.env.${env("mysql")});\nconst [rows] = await db.query("select now()");\nconsole.log(rows);\nawait db.end();`],
  mariadb: ["npm install mysql2", `import mysql from "mysql2/promise";\n\nconst db = await mysql.createConnection(process.env.${env("mariadb")});\nconst [rows] = await db.query("select now()");\nconsole.log(rows);\nawait db.end();`],
  mongo: ["npm install mongodb", `import { MongoClient } from "mongodb";\n\nconst client = await MongoClient.connect(process.env.${env("mongo")});\nconst customers = client.db().collection("customers");\nconsole.log(await customers.find().limit(5).toArray());\nawait client.close();`],
  redis: ["npm install redis", `import { createClient } from "redis";\n\nconst redis = await createClient({ url: process.env.${env("redis")} }).connect();\nawait redis.set("greeting", "hello");\nconsole.log(await redis.get("greeting"));\nawait redis.close();`],
};

const mysqlPython = (kind: DatabaseKind): [string, string] => [
  "pip install pymysql",
  `import os\nfrom urllib.parse import urlparse\nimport pymysql\n\nurl = urlparse(os.environ["${env(kind)}"])\ndb = pymysql.connect(host=url.hostname, port=url.port, user=url.username, password=url.password, database=url.path[1:])\nwith db, db.cursor() as cursor:\n    cursor.execute("select now()")\n    print(cursor.fetchall())`,
];
const PYTHON: Record<DatabaseKind, [install: string, code: string]> = {
  postgres: ['pip install "psycopg[binary]"', `import os\nimport psycopg\n\nwith psycopg.connect(os.environ["${env("postgres")}"]) as db:\n    print(db.execute("select now()").fetchall())`],
  mysql: mysqlPython("mysql"),
  mariadb: mysqlPython("mariadb"),
  mongo: ["pip install pymongo", `import os\nfrom pymongo import MongoClient\n\ndb = MongoClient(os.environ["${env("mongo")}"]).get_default_database()\nprint(list(db.customers.find().limit(5)))`],
  redis: ["pip install redis", `import os\nimport redis\n\nr = redis.from_url(os.environ["${env("redis")}"], decode_responses=True)\nr.set("greeting", "hello")\nprint(r.get("greeting"))`],
};

const GO_SQL = (driver: string, name: string, dsn: string) =>
  `package main\n\nimport (\n\t"database/sql"\n\t"fmt"\n\t"os"\n\n\t_ "${driver}"\n)\n\nfunc main() {\n\tdb, err := sql.Open("${name}", ${dsn})\n\tif err != nil {\n\t\tpanic(err)\n\t}\n\tdefer db.Close()\n\tvar now string\n\tif err := db.QueryRow("select now()").Scan(&now); err != nil {\n\t\tpanic(err)\n\t}\n\tfmt.Println(now)\n}`;
const GO: Partial<Record<DatabaseKind, [install: string, code: string]>> = {
  postgres: ["go mod init app\ngo get github.com/jackc/pgx/v5/stdlib", GO_SQL("github.com/jackc/pgx/v5/stdlib", "pgx", `os.Getenv("${env("postgres")}")`)],
  redis: [
    "go mod init app\ngo get github.com/redis/go-redis/v9",
    `package main\n\nimport (\n\t"context"\n\t"fmt"\n\t"os"\n\n\t"github.com/redis/go-redis/v9"\n)\n\nfunc main() {\n\topt, err := redis.ParseURL(os.Getenv("${env("redis")}"))\n\tif err != nil {\n\t\tpanic(err)\n\t}\n\tr := redis.NewClient(opt)\n\tctx := context.Background()\n\tr.Set(ctx, "greeting", "hello", 0)\n\tfmt.Println(r.Get(ctx, "greeting").Val())\n}`,
  ],
};

export function snippetsFor(kind: DatabaseKind): Snippet[] {
  const made: Snippet[] = [
    { id: "node", label: "Node.js", install: NODE[kind][0], code: NODE[kind][1] },
    { id: "python", label: "Python", install: PYTHON[kind][0], code: PYTHON[kind][1] },
  ];
  const go = GO[kind];
  if (go) made.push({ id: "go", label: "Go", install: go[0], code: go[1] });
  return made;
}
