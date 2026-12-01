'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '../I18nProvider';

interface UseXiaomiAuthOptions {
  defaultRegion: string;
  onRefresh: () => Promise<void>;
  setSyncMessage: (msg: { ok: boolean; text: string } | null) => void;
}

export function useXiaomiAuth({
  defaultRegion,
  onRefresh,
  setSyncMessage,
}: UseXiaomiAuthOptions) {
  const { t } = useI18n();
  const [syncingXiaomi, setSyncingXiaomi] = useState(false);
  const [disconnectingXiaomi, setDisconnectingXiaomi] = useState(false);
  const [showXiaomiAuthBox, setShowXiaomiAuthBox] = useState(false);
  const [xiaomiQrData, setXiaomiQrData] = useState<{
    qrImageUrl: string;
    loginUrl: string;
    qrStateToken: string;
  } | null>(null);
  const [xiaomiStartingQr, setXiaomiStartingQr] = useState(false);
  const [xiaomiUsername, setXiaomiUsername] = useState('');
  const [xiaomiPassword, setXiaomiPassword] = useState('');
  const [xiaomiRegion, setXiaomiRegion] = useState(defaultRegion || 'de');
  const [xiaomiLoggingIn, setXiaomiLoggingIn] = useState(false);
  const [xiaomi2faToken, setXiaomi2faToken] = useState<string | null>(null);
  const [xiaomi2faCode, setXiaomi2faCode] = useState('');
  const [xiaomiVerifying2fa, setXiaomiVerifying2fa] = useState(false);

  useEffect(() => {
    if (!xiaomiQrData) return;
    let active = true;
    const intervalId = setInterval(async () => {
      if (!active) return;
      try {
        const res = await fetch('/api/vendors/xiaomi/auth/qr/poll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ qrStateToken: xiaomiQrData.qrStateToken }),
        });
        const json = (await res.json()) as {
          status?: string;
          message?: string;
          error?: string;
        };
        if (!active) return;
        if (!res.ok) {
          setXiaomiQrData(null);
          setSyncMessage({
            ok: false,
            text: json.error || t('systems.errXiaomiQrScan'),
          });
          return;
        }
        if (json.status === 'expired') {
          setXiaomiQrData(null);
          setSyncMessage({
            ok: false,
            text: json.message || t('systems.errXiaomiQrExpired'),
          });
        } else if (json.status === 'connected') {
          setXiaomiQrData(null);
          setShowXiaomiAuthBox(false);
          setSyncMessage({
            ok: true,
            text: json.message || t('systems.okXiaomiQrConnected'),
          });
          await onRefresh();
        }
      } catch {
        // Continuer la tentative au cycle suivant
      }
    }, 2500);

    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [xiaomiQrData, onRefresh, setSyncMessage, t]);

  async function handleStartXiaomiQr() {
    setXiaomiStartingQr(true);
    setSyncMessage(null);
    setXiaomi2faToken(null);
    try {
      const res = await fetch('/api/vendors/xiaomi/auth/qr/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ region: xiaomiRegion }),
      });
      const json = (await res.json()) as {
        qrImageUrl?: string;
        loginUrl?: string;
        qrStateToken?: string;
        error?: string;
      };
      if (!res.ok || !json.qrImageUrl || !json.qrStateToken) {
        throw new Error(json.error || t('systems.errXiaomiQrStart'));
      }
      setXiaomiQrData({
        qrImageUrl: json.qrImageUrl,
        loginUrl: json.loginUrl ?? json.qrImageUrl,
        qrStateToken: json.qrStateToken,
      });
      setShowXiaomiAuthBox(true);
    } catch (err) {
      setSyncMessage({
        ok: false,
        text: err instanceof Error ? err.message : t('systems.errXiaomiQrStart'),
      });
    } finally {
      setXiaomiStartingQr(false);
    }
  }

  async function handleXiaomiCredentialLogin() {
    setXiaomiLoggingIn(true);
    setSyncMessage(null);
    setXiaomiQrData(null);
    try {
      const res = await fetch('/api/vendors/xiaomi/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(xiaomiUsername.trim() ? { username: xiaomiUsername.trim() } : {}),
          ...(xiaomiPassword ? { password: xiaomiPassword } : {}),
          region: xiaomiRegion,
        }),
      });
      const json = (await res.json()) as {
        status?: string;
        verifyStateToken?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || t('systems.errXiaomiLogin'));
      if (json.status === 'requires_2fa' && json.verifyStateToken) {
        setXiaomi2faToken(json.verifyStateToken);
        setShowXiaomiAuthBox(true);
        setSyncMessage({
          ok: true,
          text: json.message || t('systems.okXiaomi2faRequired'),
        });
        return;
      }
      setXiaomi2faToken(null);
      setShowXiaomiAuthBox(false);
      setXiaomiPassword('');
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okXiaomiConnected'),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text: err instanceof Error ? err.message : t('systems.errXiaomiLogin'),
      });
    } finally {
      setXiaomiLoggingIn(false);
    }
  }

  async function handleXiaomiVerify2fa() {
    if (!xiaomi2faToken || !xiaomi2faCode.trim()) return;
    setXiaomiVerifying2fa(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/xiaomi/auth/verify-2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          verifyStateToken: xiaomi2faToken,
          code: xiaomi2faCode.trim(),
        }),
      });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(json.error || t('systems.errXiaomi2faInvalid'));
      setXiaomi2faToken(null);
      setXiaomi2faCode('');
      setShowXiaomiAuthBox(false);
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okXiaomiConnected'),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text: err instanceof Error ? err.message : t('systems.errXiaomi2faInvalid'),
      });
    } finally {
      setXiaomiVerifying2fa(false);
    }
  }

  async function handleSyncXiaomi() {
    setSyncingXiaomi(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/xiaomi/sync', { method: 'POST' });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errSync', { vendor: 'Xiaomi Home' }));
      }
      setSyncMessage({
        ok: true,
        text: json.message || t('systems.okSync', { vendor: 'Xiaomi Home' }),
      });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error ? err.message : t('systems.errVendor', { vendor: 'Xiaomi Home' }),
      });
    } finally {
      setSyncingXiaomi(false);
    }
  }

  async function handleDisconnectXiaomi() {
    setDisconnectingXiaomi(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/vendors/xiaomi/disconnect', { method: 'POST' });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || t('systems.errDisconnect', { vendor: 'Xiaomi Home' }));
      }
      setXiaomiQrData(null);
      setXiaomi2faToken(null);
      setSyncMessage({ ok: true, text: t('systems.okDisconnect', { vendor: 'Xiaomi Home' }) });
      await onRefresh();
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : t('systems.errDisconnectGeneric', { vendor: 'Xiaomi Home' }),
      });
    } finally {
      setDisconnectingXiaomi(false);
    }
  }

  return {
    syncingXiaomi,
    disconnectingXiaomi,
    showXiaomiAuthBox,
    setShowXiaomiAuthBox,
    xiaomiQrData,
    setXiaomiQrData,
    xiaomiStartingQr,
    xiaomiUsername,
    setXiaomiUsername,
    xiaomiPassword,
    setXiaomiPassword,
    xiaomiRegion,
    setXiaomiRegion,
    xiaomiLoggingIn,
    xiaomi2faToken,
    xiaomi2faCode,
    setXiaomi2faCode,
    xiaomiVerifying2fa,
    handleStartXiaomiQr,
    handleXiaomiCredentialLogin,
    handleXiaomiVerify2fa,
    handleSyncXiaomi,
    handleDisconnectXiaomi,
  };
}
