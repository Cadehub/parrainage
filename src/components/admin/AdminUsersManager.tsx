'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Eye, EyeOff, Shield, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

interface AdminUserRow {
  id: string;
  full_name: string;
  email: string;
  role: string;
  is_active: boolean;
  created_at: string;
}

export function AdminUsersManager() {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/users', { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      setUsers(json.users ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim(),
          password,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Création impossible.');
        return;
      }
      toast.success(`Compte éditeur créé pour ${email.trim()}.`);
      setFullName('');
      setEmail('');
      setPassword('');
      await loadUsers();
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(user: AdminUserRow) {
    setSaving(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          admin_profile_id: user.id,
          is_active: !user.is_active,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json?.error?.message ?? 'Mise à jour impossible.');
        return;
      }
      toast.success(!user.is_active ? 'Compte activé.' : 'Compte désactivé.');
      await loadUsers();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mt-8">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-bordeaux-primary" />
          <h2 className="font-serif text-xl font-medium text-ink">
            Administrateurs — Édition des participants uniquement
          </h2>
        </div>
        <p className="mt-1 text-sm text-ink-secondary">
          Ajoutez des comptes avec le rôle <strong>EDITOR</strong> : ils peuvent uniquement
          consulter et modifier les informations des participants (noms, numéros, filières), sans
          pouvoir gérer les campagnes, attributions ou paramètres.
        </p>
      </CardHeader>

      <CardContent className="space-y-6">
        <form onSubmit={handleCreate} className="grid gap-3 rounded-card border border-surface-border bg-surface-subtle p-4 sm:grid-cols-4">
          <Input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Nom complet *"
            required
          />
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email *"
            required
          />
          <div className="relative">
            <Input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mot de passe (min 8 car.) *"
              minLength={8}
              required
              className="pr-9"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label="Afficher le mot de passe"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <Button type="submit" disabled={saving}>
            <UserPlus className="h-4 w-4" />
            <span>Ajouter l’éditeur</span>
          </Button>
        </form>

        {!loading && users.length > 0 && (
          <>
            <div className="divide-y divide-surface-border rounded-card border border-surface-border md:hidden">
              {users.map((u) => (
                <div key={u.id} className="space-y-2 p-3.5 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink">{u.full_name}</p>
                      <p className="truncate font-mono text-xs text-ink-secondary">{u.email}</p>
                    </div>
                    <Badge variant={u.is_active ? 'success' : 'danger'} className="shrink-0">
                      {u.is_active ? 'Actif' : 'Désactivé'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant={u.role === 'EDITOR' ? 'gold' : 'bordeaux'}>
                      {u.role === 'EDITOR' ? 'Éditeur (Participants)' : u.role}
                    </Badge>
                    {u.role === 'EDITOR' && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={saving}
                        onClick={() => handleToggle(u)}
                      >
                        {u.is_active ? 'Désactiver' : 'Activer'}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="hidden overflow-x-auto rounded-card border border-surface-border md:block">
              <table className="w-full text-left text-sm">
              <thead className="border-b border-surface-border bg-surface-subtle text-xs text-ink-secondary">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Nom</th>
                  <th className="px-4 py-2.5 font-medium">Email</th>
                  <th className="px-4 py-2.5 font-medium">Rôle</th>
                  <th className="px-4 py-2.5 font-medium">Statut</th>
                  <th className="px-4 py-2.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-2.5 font-medium text-ink">{u.full_name}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-ink-secondary">{u.email}</td>
                    <td className="px-4 py-2.5">
                      <Badge variant={u.role === 'EDITOR' ? 'gold' : 'bordeaux'}>
                        {u.role === 'EDITOR' ? 'Éditeur (Participants)' : u.role}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={u.is_active ? 'success' : 'danger'}>
                        {u.is_active ? 'Actif' : 'Désactivé'}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {u.role === 'EDITOR' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={() => handleToggle(u)}
                        >
                          {u.is_active ? 'Désactiver' : 'Activer'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
