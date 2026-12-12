'use client';

import React, { useEffect, useState } from 'react';
import type { UserDTO } from '@virallens/shared';
import { AuthScreen } from '@/components/AuthScreen';
import { Workspace } from '@/components/Workspace';
import { api } from '@/lib/api';

export default function HomePage() {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={setUser} />;
  }

  return (
    <Workspace
      user={user}
      onLogout={async () => {
        await api.logout();
        setUser(null);
      }}
    />
  );
}
