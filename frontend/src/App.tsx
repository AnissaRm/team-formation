import { useEffect, useState } from "react";

// Placeholder page, replaced by Safa's scaffold (router, layout, i18n).
// It only proves that the front end can reach the back end through the dev proxy.
export default function App() {
  const [status, setStatus] = useState("checking…");

  useEffect(() => {
    fetch("/api/v1/health")
      .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
      .then((body: { status: string }) => setStatus(body.status))
      .catch(() => setStatus("not reachable — is the back end running on port 8000?"));
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "2rem" }}>
      <h1>Intelligent University Team Formation System</h1>
      <p>Back end: {status}</p>
    </main>
  );
}
