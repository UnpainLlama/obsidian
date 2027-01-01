import { useEffect, useState } from "react";
import "./App.css";

type HealthResponse = {
  ok: boolean;
  application: string;
  productMode: string;
  runtime: string;
};

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/health", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`API returned HTTP ${response.status}`);
        return (await response.json()) as HealthResponse;
      })
      .then(setHealth)
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setHealthError(error instanceof Error ? error.message : "Unable to reach the API.");
      });

    return () => controller.abort();
  }, []);

  return (
    <main className="foundation">
      <header className="foundation__header">
        <div className="foundation__brand">
          <span className="foundation__mark" aria-hidden="true">P</span>
          <span>Obsidian — Pentest Knowledge Workspace</span>
        </div>
        <span className="foundation__owner-label">Private workspace</span>
      </header>

      <section className="foundation__content" aria-labelledby="foundation-title">
        <p className="foundation__eyebrow">APPLICATION FOUNDATION</p>
        <h1 id="foundation-title">Your security knowledge, organized.</h1>
        <p className="foundation__description">
          A private workspace for notes, research, authorized assessments,
          findings and evidence.
        </p>

        <div className="foundation__status" role="status" aria-live="polite">
          <span
            className={health?.ok ? "foundation__status-dot is-online" : "foundation__status-dot"}
            aria-hidden="true"
          />
          <div>
            <strong>{health?.ok ? "Worker API connected" : healthError ? "Worker API unavailable" : "Connecting to Worker API"}</strong>
            <p>
              {healthError ?? (health ? "The single-owner application foundation is responding." : "Checking the application runtime…")}
            </p>
          </div>
        </div>

        <p className="foundation__note">
          This is the development scaffold. The Obsidian-inspired workspace
          interface and pentesting features will be implemented in their planned phases.
        </p>
      </section>
    </main>
  );
}
