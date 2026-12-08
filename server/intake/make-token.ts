// Prints a new intake token and the SHA-256 hash to store in INTAKE_TOKEN_HASHES.
// The token goes into the assistant's action/tool config. Only the hash goes on the server.
import { randomBytes } from "node:crypto";
import { sha256Hex } from "./handler.ts";

const assistant = process.argv[2] ?? "chatgpt";
const token = randomBytes(32).toString("base64url");
console.log(`assistant:  ${assistant}`);
console.log(`token:      ${token}   (give to the assistant; do not commit or log it)`);
console.log(`hash entry: "${assistant}": "${sha256Hex(token)}"`);
