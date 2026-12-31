// tests/api.test.js
//
// Automated tests for the parts of the app that matter most to get right:
// access control around sharing, and file-import parsing/validation.
// Run with: npm test (node's built-in test runner + supertest).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

import { createApp } from "../server/app.js";
import { createStore } from "../server/store.js";
import { SEED_USERS, seedDocumentsFor } from "../server/seed.js";

function freshApp() {
  const tmpFile = path.join(os.tmpdir(), `ajaia-docs-test-${Date.now()}-${Math.random()}.json`);
  const store = createStore(tmpFile);
  store.seedUsersIfEmpty(SEED_USERS);
  seedDocumentsFor(store);
  const app = createApp(store);
  return { app, store, cleanup: () => fs.existsSync(tmpFile) && fs.unlinkSync(tmpFile) };
}

async function loginAgent(app, userId) {
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ userId }).expect(200);
  return agent;
}

test("unauthenticated requests to the documents API are rejected", async () => {
  const { app, cleanup } = freshApp();
  await request(app).get("/api/documents").expect(401);
  cleanup();
});

test("an owner can create, read and edit their own document", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");

  const created = await alice
    .post("/api/documents")
    .send({ title: "Test Doc" })
    .expect(201);
  const docId = created.body.document.id;

  const patched = await alice
    .patch(`/api/documents/${docId}`)
    .send({ contentHtml: "<p>hello</p>" })
    .expect(200);
  assert.equal(patched.body.document.contentHtml, "<p>hello</p>");

  const fetched = await alice.get(`/api/documents/${docId}`).expect(200);
  assert.equal(fetched.body.access, "owner");
  cleanup();
});

test("a document is invisible (403) to a user it has not been shared with", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");
  const bob = await loginAgent(app, "u_bob");

  const created = await alice.post("/api/documents").send({ title: "Private" }).expect(201);
  const docId = created.body.document.id;

  await bob.get(`/api/documents/${docId}`).expect(403);
  await bob.patch(`/api/documents/${docId}`).send({ title: "hacked" }).expect(403);
  cleanup();
});

test("a viewer share can read a document but cannot edit it; an editor share can edit it", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");
  const bob = await loginAgent(app, "u_bob");
  const carol = await loginAgent(app, "u_carol");

  const created = await alice.post("/api/documents").send({ title: "Shared doc" }).expect(201);
  const docId = created.body.document.id;

  await alice.post(`/api/documents/${docId}/shares`).send({ userId: "u_bob", role: "viewer" }).expect(201);
  await alice.post(`/api/documents/${docId}/shares`).send({ userId: "u_carol", role: "editor" }).expect(201);

  // Bob (viewer): can read, cannot write.
  const bobRead = await bob.get(`/api/documents/${docId}`).expect(200);
  assert.equal(bobRead.body.access, "viewer");
  await bob.patch(`/api/documents/${docId}`).send({ title: "bob was here" }).expect(403);

  // Carol (editor): can read and write.
  const carolRead = await carol.get(`/api/documents/${docId}`).expect(200);
  assert.equal(carolRead.body.access, "editor");
  await carol.patch(`/api/documents/${docId}`).send({ title: "carol edited this" }).expect(200);

  // Only the owner can change sharing settings.
  await carol.post(`/api/documents/${docId}/shares`).send({ userId: "u_bob", role: "editor" }).expect(403);

  // Only the owner can delete.
  await bob.delete(`/api/documents/${docId}`).expect(403);
  await alice.delete(`/api/documents/${docId}`).expect(200);
  cleanup();
});

test("the owned/shared split in GET /api/documents is correct", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");
  const bob = await loginAgent(app, "u_bob");

  const created = await alice.post("/api/documents").send({ title: "Split test" }).expect(201);
  await alice.post(`/api/documents/${created.body.document.id}/shares`).send({ userId: "u_bob", role: "viewer" }).expect(201);

  const bobList = await bob.get("/api/documents").expect(200);
  assert.ok(bobList.body.shared.some((d) => d.id === created.body.document.id));
  assert.ok(!bobList.body.owned.some((d) => d.id === created.body.document.id));

  const aliceList = await alice.get("/api/documents").expect(200);
  assert.ok(aliceList.body.owned.some((d) => d.id === created.body.document.id));
  cleanup();
});

test("importing a .md file converts markdown to HTML and creates a document", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");

  const res = await alice
    .post("/api/import")
    .attach("file", Buffer.from("# Title\n\nSome **bold** text.\n"), "notes.md")
    .expect(201);

  assert.equal(res.body.document.title, "notes");
  assert.match(res.body.document.contentHtml, /<h1>Title<\/h1>/);
  assert.match(res.body.document.contentHtml, /<strong>bold<\/strong>/);
  cleanup();
});

test("importing a .txt file wraps paragraphs and escapes HTML-like content", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");

  const res = await alice
    .post("/api/import")
    .attach("file", Buffer.from("Hello <script>alert(1)</script>\n\nSecond paragraph."), "plain.txt")
    .expect(201);

  assert.match(res.body.document.contentHtml, /<p>/);
  assert.doesNotMatch(res.body.document.contentHtml, /<script>/);
  cleanup();
});

test("importing an unsupported file type is rejected with 400", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");

  await alice
    .post("/api/import")
    .attach("file", Buffer.from("%PDF-1.4 not a real pdf"), "resume.pdf")
    .expect(400);
  cleanup();
});

test("importing a .docx file converts it via mammoth and creates a document", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");

  const docxPath = path.join(__dirname, "fixtures", "sample.docx");
  const res = await alice
    .post("/api/import")
    .attach("file", docxPath, "project-notes.docx")
    .expect(201);

  assert.equal(res.body.document.title, "project-notes");
  assert.match(res.body.document.contentHtml, /<h1>Hello from docx<\/h1>/);
  assert.match(res.body.document.contentHtml, /<strong>Second paragraph<\/strong>/);
  cleanup();
});

test("importing a .docx file that is not a valid docx is rejected with 400", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");

  await alice
    .post("/api/import")
    .attach("file", Buffer.from("this is not a real docx file"), "fake.docx")
    .expect(400);
  cleanup();
});

test("creating a document with an overlong title is rejected with 400", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");

  await alice
    .post("/api/documents")
    .send({ title: "x".repeat(500) })
    .expect(400);
  cleanup();
});

// ---------- version history ----------

test("editing a document's content creates a version of the prior state, which can be previewed and restored", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");

  const created = await alice.post("/api/documents").send({ title: "Versioned" }).expect(201);
  const docId = created.body.document.id;

  // No versions yet -- the document was just created with empty content.
  const beforeEdits = await alice.get(`/api/documents/${docId}/versions`).expect(200);
  assert.equal(beforeEdits.body.versions.length, 0);

  await alice.patch(`/api/documents/${docId}`).send({ contentHtml: "<p>draft one</p>" }).expect(200);
  await alice.patch(`/api/documents/${docId}`).send({ contentHtml: "<p>draft two</p>" }).expect(200);

  const afterEdits = await alice.get(`/api/documents/${docId}/versions`).expect(200);
  // Two content-changing edits -> two prior states snapshotted.
  assert.equal(afterEdits.body.versions.length, 2);

  // Find the version that captured the document's original (empty) state,
  // without assuming list order (timestamps for two fast edits can tie).
  const details = await Promise.all(
    afterEdits.body.versions.map((v) => alice.get(`/api/documents/${docId}/versions/${v.id}`).expect(200))
  );
  const emptyVersion = details.find((d) => d.body.version.contentHtml === "");
  assert.ok(emptyVersion, "expected one version to capture the original empty content");

  await alice.post(`/api/documents/${docId}/versions/${emptyVersion.body.version.id}/restore`).expect(200);
  const restored = await alice.get(`/api/documents/${docId}`).expect(200);
  assert.equal(restored.body.document.contentHtml, "");

  // Restoring itself snapshots the pre-restore state, so nothing is lost.
  const afterRestore = await alice.get(`/api/documents/${docId}/versions`).expect(200);
  assert.equal(afterRestore.body.versions.length, 3);
  cleanup();
});

test("a viewer can see version history but cannot restore a version", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");
  const bob = await loginAgent(app, "u_bob");

  const created = await alice.post("/api/documents").send({ title: "Shared versioned" }).expect(201);
  const docId = created.body.document.id;
  await alice.post(`/api/documents/${docId}/shares`).send({ userId: "u_bob", role: "viewer" }).expect(201);
  await alice.patch(`/api/documents/${docId}`).send({ contentHtml: "<p>v1</p>" }).expect(200);

  const versions = await bob.get(`/api/documents/${docId}/versions`).expect(200);
  const versionId = versions.body.versions[0].id;
  await bob.post(`/api/documents/${docId}/versions/${versionId}/restore`).expect(403);
  cleanup();
});

// ---------- comments ----------

test("an owner can comment, a viewer can also comment (commenting doesn't need edit access)", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");
  const bob = await loginAgent(app, "u_bob");

  const created = await alice.post("/api/documents").send({ title: "Commentable" }).expect(201);
  const docId = created.body.document.id;
  await alice.post(`/api/documents/${docId}/shares`).send({ userId: "u_bob", role: "viewer" }).expect(201);

  await alice
    .post(`/api/documents/${docId}/comments`)
    .send({ text: "Owner's note", quote: "" })
    .expect(201);
  await bob
    .post(`/api/documents/${docId}/comments`)
    .send({ text: "Viewer's question", quote: "the quoted bit" })
    .expect(201);

  const list = await alice.get(`/api/documents/${docId}/comments`).expect(200);
  assert.equal(list.body.comments.length, 2);
  assert.ok(list.body.comments.some((c) => c.text === "Viewer's question" && c.quote === "the quoted bit"));
  cleanup();
});

test("only a comment's author or the document owner can delete it; resolving toggles correctly", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");
  const bob = await loginAgent(app, "u_bob");
  const carol = await loginAgent(app, "u_carol");

  const created = await alice.post("/api/documents").send({ title: "Moderated" }).expect(201);
  const docId = created.body.document.id;
  await alice.post(`/api/documents/${docId}/shares`).send({ userId: "u_bob", role: "viewer" }).expect(201);
  await alice.post(`/api/documents/${docId}/shares`).send({ userId: "u_carol", role: "viewer" }).expect(201);

  const comment = await bob
    .post(`/api/documents/${docId}/comments`)
    .send({ text: "Bob's comment" })
    .expect(201);
  const commentId = comment.body.comment.id;

  // Carol (neither author nor owner) cannot delete Bob's comment.
  await carol.delete(`/api/documents/${docId}/comments/${commentId}`).expect(403);

  // The owner can resolve it, and can delete it even though Alice isn't the author.
  const resolved = await alice
    .patch(`/api/documents/${docId}/comments/${commentId}`)
    .send({ resolved: true })
    .expect(200);
  assert.equal(resolved.body.comment.resolved, true);

  await alice.delete(`/api/documents/${docId}/comments/${commentId}`).expect(200);
  const afterDelete = await alice.get(`/api/documents/${docId}/comments`).expect(200);
  assert.equal(afterDelete.body.comments.length, 0);
  cleanup();
});

// ---------- presence ----------

test("presence shows other users who recently heartbeated, but not yourself", async () => {
  const { app, cleanup } = freshApp();
  const alice = await loginAgent(app, "u_alice");
  const bob = await loginAgent(app, "u_bob");

  const created = await alice.post("/api/documents").send({ title: "Live doc" }).expect(201);
  const docId = created.body.document.id;
  await alice.post(`/api/documents/${docId}/shares`).send({ userId: "u_bob", role: "editor" }).expect(201);

  await alice.post(`/api/documents/${docId}/presence`).send({ index: 3, length: 0 }).expect(200);
  await bob.post(`/api/documents/${docId}/presence`).send({ index: 7, length: 2 }).expect(200);

  const aliceView = await alice.get(`/api/documents/${docId}/presence`).expect(200);
  assert.equal(aliceView.body.users.length, 1);
  assert.equal(aliceView.body.users[0].userId, "u_bob");
  assert.deepEqual(aliceView.body.users[0].cursor, { index: 7, length: 2 });
  cleanup();
});
