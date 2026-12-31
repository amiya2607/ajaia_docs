// server/seed.js
//
// Seeded demo identities + starter documents, used instead of real
// authentication (explicitly allowed by the assignment: "You may simulate
// users with seeded accounts, mocked auth, or a lightweight login flow").
//
// There are no passwords. The login screen is a "sign in as" picker over
// these three accounts, which is enough to demonstrate the owner/shared
// distinction and the share-granting flow without building real auth.

export const SEED_USERS = [
  { id: "u_alice", name: "Alice Chen", email: "alice@ajaia.demo" },
  { id: "u_bob", name: "Bob Martinez", email: "bob@ajaia.demo" },
  { id: "u_carol", name: "Carol Singh", email: "carol@ajaia.demo" },
];

export function seedDocumentsFor(store) {
  // Only seed documents the very first time the store is created (empty db).
  const { owned: aliceOwned } = store.listDocumentsForUser("u_alice");
  if (aliceOwned.length > 0) return;

  const welcome = store.createDocument({
    title: "Welcome to Ajaia Docs",
    ownerId: "u_alice",
    contentHtml:
      "<h1>Welcome to Ajaia Docs</h1>" +
      "<p>This is a <strong>seeded demo document</strong> owned by Alice. " +
      "It is shared with <em>Bob</em> as an editor and with <em>Carol</em> as a viewer, " +
      "so you can sign in as any of the three demo accounts and see the owned/shared " +
      "distinction working immediately.</p>" +
      "<ul><li>Bold, italic and underline formatting</li>" +
      "<li>Headings and lists</li>" +
      "<li>Autosave as you type</li></ul>" +
      "<p>Try editing this document, renaming it, or creating a new one from the sidebar.</p>",
  });
  store.upsertShare({ documentId: welcome.id, userId: "u_bob", role: "editor" });
  store.upsertShare({ documentId: welcome.id, userId: "u_carol", role: "viewer" });

  store.createDocument({
    title: "Bob's Private Notes",
    ownerId: "u_bob",
    contentHtml:
      "<h2>Private notes</h2><p>Only Bob can see this one &mdash; it has not been shared with anyone.</p>",
  });

  store.createDocument({
    title: "Q1 Planning Draft",
    ownerId: "u_carol",
    contentHtml:
      "<h2>Q1 Planning</h2><p>A draft owned by Carol. Share it with a teammate using the Share button.</p>",
  });
}
