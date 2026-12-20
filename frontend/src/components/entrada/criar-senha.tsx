'use client';

import { useState } from 'react';

// O primeiro acesso com a senha provisória (mig 593): a senha que o gestor definiu só serve para chegar aqui. A pessoa cria a
// dela neste passo, dentro do mesmo cartão da entrada, e o login segue na mesma chamada — o servidor só abre a sessão depois.
export function CriarSenha({
  enviando,
  erro,
  onCriar,
  onVoltar,
}: {
  enviando: boolean;
  /** A recusa do servidor (senha fácil, igual à provisória…). */
  erro: string;
  onCriar: (nova: string) => void;
  onVoltar: () => void;
}) {
  const [nova, setNova] = useState('');
  const [repete, setRepete] = useState('');
  const [mostrar, setMostrar] = useState(false);
  const [falta, setFalta] = useState('');
  const aviso = falta || erro;

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    const limpa = nova.trim();
    if (limpa.length < 6) return setFalta('A senha deve ter ao menos 6 caracteres.');
    if (limpa !== repete.trim()) return setFalta('As duas senhas estão diferentes. Digite de novo.');
    setFalta('');
    onCriar(limpa);
  }

  return (
    <form onSubmit={enviar} noValidate>
      <p className="lock-welcome" id="criar-senha-explica">
        A senha que você usou é provisória. Crie uma senha só sua para entrar.
      </p>
      <div className={`field${aviso ? ' err' : ''}`}>
        <label htmlFor="nova-senha">Nova senha</label>
        <div className="in-wrap">
          <input
            id="nova-senha"
            type={mostrar ? 'text' : 'password'}
            autoComplete="new-password"
            aria-describedby="criar-senha-explica criar-senha-regra"
            value={nova}
            onChange={(e) => setNova(e.target.value)}
            disabled={enviando}
            required
            autoFocus
          />
          <button type="button" className="eye" aria-label={mostrar ? 'Ocultar senha' : 'Mostrar senha'} onClick={() => setMostrar((s) => !s)}>
            {mostrar ? '🙈' : '👁'}
          </button>
        </div>
        <div className="field-msg show" id="criar-senha-regra" style={{ color: '#9FB2C8' }}>
          Ao menos 6 caracteres. Sequência (123456), número repetido e o seu usuário não valem.
        </div>
      </div>
      <div className={`field${aviso ? ' err' : ''}`}>
        <label htmlFor="repete-senha">Repita a nova senha</label>
        <div className="in-wrap">
          <input
            id="repete-senha"
            type={mostrar ? 'text' : 'password'}
            autoComplete="new-password"
            value={repete}
            onChange={(e) => setRepete(e.target.value)}
            disabled={enviando}
            required
          />
        </div>
        <div className={`field-msg msg-err${aviso ? ' show' : ''}`} role="alert" aria-live="assertive">
          {aviso}
        </div>
      </div>
      <button type="submit" className={`btn-submit${enviando ? ' loading' : ''}`} disabled={enviando}>
        <span className="spinner" />
        <span>{enviando ? 'Entrando…' : 'Criar a senha e entrar'}</span>
      </button>
      <div className="audit-note">🔒 Só você vai saber esta senha. Nem quem cadastrou consegue vê-la.</div>
      <button type="button" className="lock-troca" onClick={onVoltar} disabled={enviando}>
        voltar e entrar com outro usuário
      </button>
    </form>
  );
}
