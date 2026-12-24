/** Shown (with HTTP 404) for unknown, draft, revoked or replaced invitation links. */
export default function InvitationNotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-ivory px-4">
      <div className="card max-w-md text-center">
        <h1 className="font-serif text-2xl font-semibold text-ink">Invitation not available</h1>
        <p className="mt-3 text-ink/70">
          This invitation link is not valid. It may have been replaced or withdrawn. Please
          contact the couple for a new link.
        </p>
      </div>
    </main>
  );
}
