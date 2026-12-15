import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import Link from 'next/link';
import { supabase } from '../lib/supabase';

export default function SuccessCredits() {
  const router = useRouter();
  const [payment, setPayment] = useState({ status: 'checking', credits: null });

  useEffect(() => {
    if (!router.isReady) return undefined;
    const sessionId = router.query.session_id;
    if (typeof sessionId !== 'string') {
      setPayment({ status: 'invalid', credits: null });
      return undefined;
    }

    let stopped = false;
    let inFlight = false;
    let attempts = 0;
    let timer;
    const checkPayment = async () => {
      if (inFlight || stopped) return;
      inFlight = true;
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          setPayment({ status: 'unauthenticated', credits: null });
          stopped = true;
          return;
        }
        const response = await fetch(`/api/credits/status?session_id=${encodeURIComponent(sessionId)}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Vérification impossible');
        setPayment(data);
        if (['confirmed', 'refunded', 'expired', 'pending'].includes(data.status)) {
          if (data.status !== 'pending') stopped = true;
        }
      } catch (error) {
        setPayment({ status: 'error', credits: null, message: error?.message });
      } finally {
        attempts += 1;
        inFlight = false;
        if (!stopped && attempts >= 20) {
          stopped = true;
          setPayment((current) => current.status === 'processing' || current.status === 'checking'
            ? { ...current, status: 'delayed' } : current);
        }
      }
    };
    checkPayment();
    timer = window.setInterval(checkPayment, 2500);
    return () => { stopped = true; if (timer) window.clearInterval(timer); };
  }, [router.isReady, router.query.session_id]);

  const confirmed = payment.status === 'confirmed';
  const title = confirmed
    ? `${payment.credits} crédit${payment.credits > 1 ? 's' : ''} ajouté${payment.credits > 1 ? 's' : ''}.`
    : payment.status === 'refunded' ? 'Paiement remboursé'
      : payment.status === 'expired' ? 'Session expirée'
        : payment.status === 'pending' ? 'Paiement non confirmé'
          : 'Vérification du paiement';

  const description = confirmed
    ? 'Le paiement est confirmé et les crédits ont été ajoutés à ton compte.'
    : payment.status === 'refunded' ? 'Le remboursement a été pris en compte. Les crédits restants liés à cet achat ont été retirés.'
      : payment.status === 'expired' ? 'Cette session de paiement a expiré. Aucun crédit n’a été ajouté.'
        : payment.status === 'pending' ? 'Le paiement n’a pas été confirmé. Aucun crédit n’a été ajouté.'
          : payment.status === 'delayed' || payment.status === 'processing'
            ? 'Stripe traite encore le paiement. Les crédits seront ajoutés uniquement après sa confirmation. Consulte ton compte dans quelques instants.'
            : payment.status === 'unauthenticated' ? 'Connecte-toi au compte utilisé pour effectuer cet achat afin de vérifier le paiement.'
              : payment.message || 'Nous vérifions le statut directement auprès de Stripe. Ne relance pas le paiement avant cette vérification.';

  return (
    <>
      <Head><title>{confirmed ? 'Crédits ajoutés' : 'Statut du paiement'} · Photo Studio</title></Head>
      <div className="page"><div className="box">
        <span className={`status-icon ${confirmed ? 'success' : ''}`}>{confirmed ? '✓' : '…'}</span>
        <span className="eyebrow">{confirmed ? 'Paiement confirmé' : 'Statut du paiement'}</span>
        <h1 className="title">{title}</h1>
        <p className="sub">{description}</p>
        {confirmed && <Link href="/app"><button className="btn btn-primary btn-block">Générer une photo →</button></Link>}
        <Link href="/account"><button className="btn btn-ghost btn-block" style={{ marginTop: 10 }}>Voir mon studio</button></Link>
        {['processing', 'delayed', 'checking', 'error'].includes(payment.status) && <p className="note">Le webhook Stripe peut nécessiter quelques secondes. Ton solde ne sera modifié qu’une fois le paiement vérifié.</p>}
      </div></div>
      <style jsx>{`
        .page { min-height:100vh; background:var(--bg); display:flex; align-items:center; justify-content:center; padding:20px; }
        .box { width:100%; max-width:420px; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--r-lg); padding:48px 40px; text-align:center; }
        .status-icon { display:block; width:52px; height:52px; background:var(--bg-soft); border:1px solid var(--border); border-radius:50%; line-height:52px; font-size:22px; margin:0 auto 28px; color:var(--ink-muted); }
        .status-icon.success { background:rgba(110,199,154,.12); border-color:rgba(110,199,154,.3); color:var(--success); }
        .eyebrow { font-family:var(--font-mono); font-size:10px; color:var(--ink-muted); letter-spacing:2px; text-transform:uppercase; display:block; margin-bottom:10px; }
        .title { font-size:26px; font-weight:700; letter-spacing:-0.02em; margin:0 0 10px; }
        .sub { font-size:14px; color:var(--ink-muted); margin:0 0 24px; line-height:1.6; }
        .note { margin-top:18px; font-size:12px; line-height:1.5; color:var(--ink-faint); }
      `}</style>
    </>
  );
}
