'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { Dialogo } from '@/components/ui/sobreposto';
import { CARTAO, NEUTRO, PRIMARIO, Selo, mensagemDe, quando, soHora } from './comum';

// Parte "Chave do vigia" (VG-3): só a Diretoria gera ou troca. A chave aparece uma vez só, nesta tela; o Regem guarda um
// resumo dela. Ela vai como "segredo de rede" no ambiente da nuvem da Anthropic: a nuvem a põe no pedido ao Regem depois
// que ele sai da máquina do vigia — o vigia nunca a vê. A troca faz a anterior parar na hora. O pedido leva o id da chave que a
// tela mostrou: outra no lugar dela = 409 (V128).

type Chave = { situacao: 'sem' | 'ligada' | 'esperando'; id: string | null; geradaEm: string | null; geradaPor: string | null; ultimaEntregaEm: string | null };

function PassosDaNuvem() {
  return (
    <>
      <h3 className="mt-4 text-sm font-semibold text-slate-100">Onde colar (na nuvem da Anthropic)</h3>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-slate-200">
        <li>
          Abra <b>claude.ai/code</b>, conectado com a conta da rotina do vigia.
        </li>
        <li>
          Na tela de nova sessão, abra o seletor de ambiente (o primeiro controle na linha logo abaixo da caixa de mensagem) e edite o ambiente <b>Default</b>, que é o do vigia.
        </li>
        <li>
          Na linha <b>Network secrets</b>, adicione um segredo:
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>
              <b>Allowed websites</b>: <code className="break-all font-mono text-xs">api.dmsregem.com</code>
            </li>
            <li>
              <b>Custom headers</b> › <b>Header name</b>: <code className="break-all font-mono text-xs">X-Regem-Vigia-Token</code>
            </li>
            <li>
              <b>Prefix</b>: apague o &quot;Bearer&quot; e deixe vazio
            </li>
            <li>
              <b>Value</b>: cole a chave
            </li>
          </ul>
        </li>
        <li>
          Clique em <b>Save changes</b>. Vale a partir da próxima volta do vigia.
        </li>
      </ol>
      <p className="mt-2 text-xs text-slate-300">Como conferir: depois da próxima volta (no máximo 3 horas), a faixa do topo mostra &quot;O vigia está entregando&quot; e a volta aparece em &quot;Voltas&quot;.</p>
    </>
  );
}

export function ParteChave({ ehDiretoria, proximaPrevista, aoMudar }: { ehDiretoria: boolean; proximaPrevista: string | null; aoMudar: () => void }) {
  const [chave, setChave] = useState<Chave | null>(null);
  const [erro, setErro] = useState('');
  const [nova, setNova] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erroAcao, setErroAcao] = useState('');
  const [copiado, setCopiado] = useState('');
  const campo = useRef<HTMLElement | null>(null);
  const leitura = useRef(0);

  const ler = useCallback(async () => {
    const vez = ++leitura.current;
    setErro('');
    try {
      const r = (await distApi.chaveDoVigia()) as Chave;
      if (vez === leitura.current) setChave(r);
    } catch (e) {
      if (vez === leitura.current) setErro(mensagemDe(e, 'Não consegui ler a chave do vigia.'));
    }
  }, []);

  useEffect(() => {
    if (ehDiretoria) void ler();
  }, [ehDiretoria, ler]);

  async function gerar() {
    if (!chave) return;
    setOcupado(true);
    setErroAcao('');
    setCopiado('');
    try {
      const r = (await distApi.gerarChaveDoVigia(chave.id)) as { id: string; chave: string; geradaEm: string };
      setNova(r.chave);
      setConfirmar(false);
      aoMudar();
      await ler();
    } catch (e) {
      setConfirmar(false);
      setErroAcao(mensagemDe(e, 'Não consegui gerar a chave.'));
      await ler();
    } finally {
      setOcupado(false);
    }
  }

  async function copiar() {
    if (!nova) return;
    try {
      await navigator.clipboard.writeText(nova);
      setCopiado('Copiada.');
    } catch {
      // Sem a área de transferência (navegador recusou): seleciona o texto para o Ctrl+C.
      const el = campo.current;
      if (el) {
        const faixa = document.createRange();
        faixa.selectNodeContents(el);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(faixa);
      }
      setCopiado('Não consegui copiar sozinho: a chave está selecionada, use Ctrl+C.');
    }
  }

  if (!ehDiretoria) {
    return (
      <div className={CARTAO}>
        <h3 className="text-sm font-semibold text-slate-100">Chave do vigia</h3>
        <p className="mt-1 text-sm text-slate-300">Só a Diretoria gera ou troca a chave do vigia. Você vê os achados e as voltas e pode decidir sobre os achados.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center justify-between gap-3`} role="alert">
          <p className="text-sm text-red-300">{erro}</p>
          <button type="button" className={NEUTRO} onClick={() => void ler()}>
            Tentar de novo
          </button>
        </div>
      )}
      {!chave && !erro && <p className="text-sm text-slate-400">Lendo a chave…</p>}
      {erroAcao && (
        <p className="text-sm text-red-300" role="alert">
          {erroAcao}
        </p>
      )}

      {nova && (
        <div className={`${CARTAO} border-amber-500/50`}>
          <h3 className="text-sm font-semibold text-slate-100">A chave nova</h3>
          <p className="mt-1 text-sm text-slate-300">Copie agora. Ela aparece só esta vez. Se fechar sem copiar, gere outra.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code ref={campo} className="min-w-0 max-w-full break-all rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-amber-200">
              {nova}
            </code>
            <button type="button" className={PRIMARIO} onClick={() => void copiar()}>
              Copiar
            </button>
            <span className="text-xs text-slate-300" role="status">
              {copiado}
            </span>
          </div>
          <PassosDaNuvem />
          <button type="button" className={`${NEUTRO} mt-3`} onClick={() => setNova(null)}>
            Já colei, fechar
          </button>
        </div>
      )}

      {chave && !nova && chave.situacao === 'sem' && (
        <div className={CARTAO}>
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100">
            Chave do vigia <Selo tom="neutro">Sem chave</Selo>
          </h3>
          <p className="mt-1 max-w-3xl text-sm text-slate-300">
            Sem a chave, o Regem recusa as entregas do vigia. Gere aqui e cole na nuvem da Anthropic, como &quot;segredo de rede&quot;. O vigia nunca vê a chave: a nuvem a põe no pedido depois que ele sai da máquina do vigia, e só nos pedidos para{' '}
            <code className="font-mono text-xs">api.dmsregem.com</code>.
          </p>
          <button type="button" className={`${PRIMARIO} mt-3`} disabled={ocupado} onClick={() => void gerar()}>
            {ocupado ? 'Gerando…' : 'Gerar a chave'}
          </button>
        </div>
      )}

      {chave && chave.situacao === 'ligada' && !nova && (
        <div className={CARTAO}>
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100">
            Chave do vigia <Selo tom="ok">Ligada</Selo>
          </h3>
          <p className="mt-1 max-w-3xl text-sm text-slate-300">
            Gerada {quando(chave.geradaEm)}
            {chave.geradaPor ? ` por ${chave.geradaPor}` : ''}. Última entrega com ela: {quando(chave.ultimaEntregaEm)}. O Regem guarda só um resumo da chave: ninguém consegue vê-la de novo, nem aqui.
          </p>
          <button type="button" className={`${NEUTRO} mt-3`} disabled={ocupado} onClick={() => setConfirmar(true)}>
            Trocar a chave
          </button>
        </div>
      )}

      {chave && chave.situacao === 'esperando' && !nova && (
        <div className={CARTAO}>
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100">
            Chave do vigia <Selo tom="warn">Esperando a 1ª entrega</Selo>
          </h3>
          <p className="mt-1 max-w-3xl text-sm text-slate-300">
            Gerada {quando(chave.geradaEm)}
            {chave.geradaPor ? ` por ${chave.geradaPor}` : ''}. Nenhuma volta chegou com ela ainda.
            {proximaPrevista ? ` A próxima volta do vigia é por volta das ${soHora(proximaPrevista)}.` : ' O vigia roda a cada 3 horas.'} Se passar de 4 horas sem entrega, confira o segredo de rede na nuvem: o site, o nome do cabeçalho e o prefixo vazio.
          </p>
          <button type="button" className={`${NEUTRO} mt-3`} disabled={ocupado} onClick={() => setConfirmar(true)}>
            Trocar a chave
          </button>
        </div>
      )}

      {confirmar && (
        <Dialogo
          titulo="Trocar a chave do vigia?"
          alerta
          aoFechar={() => setConfirmar(false)}
          rodape={
            <>
              <button type="button" className={NEUTRO} disabled={ocupado} onClick={() => setConfirmar(false)}>
                Manter a atual
              </button>
              <button type="button" className={PRIMARIO} disabled={ocupado} onClick={() => void gerar()}>
                {ocupado ? 'Trocando…' : 'Trocar e mostrar a nova'}
              </button>
            </>
          }
        >
          <p className="text-sm">
            A chave atual para na hora. O vigia só volta a entregar quando você colar a nova no segredo de rede da nuvem da Anthropic. Até lá, o console mostra &quot;sem volta&quot; depois de 4 horas.
          </p>
        </Dialogo>
      )}
    </div>
  );
}
