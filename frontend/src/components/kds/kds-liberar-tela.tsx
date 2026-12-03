'use client';

import { useEffect, useRef, useState } from 'react';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';

/**
 * "Liberar com a senha do gerente" (mig 547; decisão do dono, 02/12/2026: na cozinha, o que o presidente configurou só muda
 * com o login de um gerente). O diálogo da própria tela do KDS (as classes `k-`, nos dois temas). Quem confere a senha é o
 * servidor (presidente ou gerente com acesso; limite de tentativas); aqui só se pede e se mostra a resposta. A liberação
 * vale só nesta tela, até fechar.
 *
 * O aparelho da cozinha é compartilhado: o navegador não preenche nem oferece guardar esta senha (V54 — `useSenhaSemSalvar`).
 */
export function KdsLiberarTela({ aoFechar, aoLiberar }: { aoFechar: () => void; aoLiberar: (senha: string) => Promise<string | null> }) {
  const senhaSemSalvar = useSenhaSemSalvar();
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const campo = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    setTimeout(() => campo.current?.focus({ preventScroll: true }), 0);
  }, []);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!senha || enviando) return;
    setEnviando(true);
    setErro('');
    const motivo = await aoLiberar(senha);
    if (motivo) {
      setErro(motivo);
      setSenha('');
      setEnviando(false);
      setTimeout(() => campo.current?.focus({ preventScroll: true }), 0);
    }
  }

  return (
    <>
      <button type="button" className="k-fundo k-por-cima" aria-label="Cancelar" tabIndex={-1} onClick={aoFechar} />
      <form className="k-dialogo k-por-cima" role="dialog" aria-modal="true" aria-labelledby="kds-liberar-titulo" onSubmit={(e) => void enviar(e)}>
        <h2 id="kds-liberar-titulo">Liberar as opções desta tela?</h2>
        <div className="k-dcorpo">
          <p>Esta tela abre como foi configurado em Produção &amp; KDS. Com a senha de um gerente ou do presidente, as opções mudam aqui até fechar a tela.</p>
          <label htmlFor="kds-liberar-senha">
            <b>Senha do gerente ou do presidente</b>
          </label>
          <input
            ref={campo}
            id="kds-liberar-senha"
            className="k-campo"
            {...senhaSemSalvar}
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            aria-invalid={erro ? true : undefined}
            aria-describedby={erro ? 'kds-liberar-erro' : undefined}
          />
          {erro && (
            <p id="kds-liberar-erro" role="alert" className="k-erro-texto">
              {erro}
            </p>
          )}
        </div>
        <div className="k-gpe">
          <button type="button" className="k-bt" onClick={aoFechar} disabled={enviando}>
            Cancelar
          </button>
          <button type="submit" className="k-bt pri" disabled={!senha || enviando}>
            {enviando ? 'Conferindo…' : 'Liberar'}
          </button>
        </div>
      </form>
    </>
  );
}
