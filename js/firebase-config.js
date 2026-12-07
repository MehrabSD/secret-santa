// Firebase project for the live site. Realtime Database only needs its URL and the project id;
// the database rules (database.rules.json) decide what anyone can read or write.
// Set this to null to run in preview mode, where data stays in this browser only.
export const firebaseConfig = {
  projectId: 'secret-santa-97a21',
  databaseURL: 'https://secret-santa-97a21-default-rtdb.asia-southeast1.firebasedatabase.app',
};
