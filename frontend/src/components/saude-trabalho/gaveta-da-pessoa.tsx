'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { Anotado, Botao, Fazer, GavetaDaPessoa as Pessoa, LinhaDaGaveta, Mandado } from '@/lib/saude-trabalho';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Secao } from '@/components/financeiro/contas/pecas';
import { Faixa, ListaDePares } from '@/components/prazos-pessoas/pecas';
import { doErro } from '@/components/prazos-pessoas/use-envio';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { DialogoDaEntrega } from './dialogo-da-entrega';
import { DialogoDaMudanca } from './dialogo-da-mudanca';
import { DialogoDoExame } from './dialogo-do-exame';
import { DialogoDoTreino } from './dialogo-do-treino';
import { DialogoDaFoto, DialogoDaTroca, DialogoDeDesfazer, DialogoDoExtintor } from './dialogos-curtos';
import { MarcarNaClinica } from './marcar-na-clinica';
import { Dica, Linhas, verPapel, type PropsDoDialogo } from './pecas';

// A GAVETA DA PESSOA (protótipo `mockups/regem-saude-e-seguranca.html`, parte "A equipe"): o exame, os treinos, o equipamento e o que só ela
// pode confirmar. As frases, os selos e os botões vêm do servidor, já com a régua de quem olha. Depois de cada gravação, a gaveta mostra o
// estado que ele devolveu; se alguém mudou no meio, mostra o de agora e nada foi gravado.

const CORPO = 'saude-corpo';

type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'fora'; msg: string } | { tipo: 'pronto'; g: Pessoa };
type Aberto = { fazer: Fazer; alvo: string | null; linha: LinhaDaGaveta | null } | null;

/** O diálogo de cada botão. `marcar` abre a mensagem à clínica; `pedir`, `nao_trocar` e `ver_papel` vão direto. */
const DIALOGOS: Partial<Record<Fazer, (p: PropsDoDialogo) => React.ReactNode>> = {
  exame: DialogoDoExame,
  mudanca: DialogoDaMudanca,
  treino: DialogoDoTreino,
  extintor: DialogoDoExtintor,
  entrega: DialogoDaEntrega,
  trocar: DialogoDaTroca,
  desfazer: DialogoDeDesfazer,
  mandar_papel: DialogoDaFoto,
};

export function GavetaDaPessoa({ id, voltarPara, aoFechar, aoMudar }: { id: string; voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [aberto, setAberto] = useState<Aberto>(null);
  const [parada, setParada] = useState(false);
  const ocupada = useRef(false);
  const ler = useRef(soAMaisNova()).current;

  const trocar = useCallback(
    (g: Pessoa) => {
      ler.invalidar();
      setEstado({ tipo: 'pronto', g });
    },
    [ler],
  );
  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'lendo' }));
    void ler(
      () => apiSaude.ver(id),
      (g) => setEstado({ tipo: 'pronto', g }),
      (e) => {
        if (e instanceof ApiError && e.status === 404) return setEstado({ tipo: 'fora', msg: handleApiError(e, 'Esta pessoa não está na equipe de hoje.') });
        const msg = handleApiError(e, 'Não consegui abrir esta pessoa agora. Nada mudou.');
        // A releitura que falhou de passagem não apaga o que já estava na tela.
        setEstado((antes) => (antes.tipo === 'pronto' && falhaDePassagem(e) ? antes : { tipo: 'erro', msg }));
      },
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const gravou = (r: Anotado | Mandado, aviso?: string) => {
    setAberto(null);
    aoMudar();
    if ('mandou' in r && !r.mandou) toast.error(r.feito, 9000);
    else toast.success(r.feito);
    if (aviso) toast.error(aviso, 9000);
    if (r.gaveta) trocar(r.gaveta);
    else aoFechar();
  };
  /** O que se via não vale mais: a gaveta mostra o de agora, ou fecha se a pessoa saiu da equipe. O resto fica escrito no diálogo. */
  const naoVale = (e: ApiError): boolean => {
    const mudou = e.code === 'PESSOA_MUDOU' || e.code === 'JA_SAIU';
    if (!mudou && e.status !== 404) return false;
    setAberto(null);
    aoMudar();
    toast.error(handleApiError(e, 'Isto mudou depois que você abriu. Confira de novo.'), 9000);
    const { gaveta: agora } = doErro<{ gaveta: Pessoa | null }>(e);
    if (e.code === 'PESSOA_NAO_ENCONTRADA' || agora === null) aoFechar();
    else if (agora) trocar(agora);
    else carregar();
    return true;
  };
  const direto = async (chamar: () => Promise<Anotado | Mandado>) => {
    if (ocupada.current) return;
    ocupada.current = true;
    setParada(true);
    try {
      gravou(await chamar());
    } catch (e) {
      if (!(e instanceof ApiError && naoVale(e))) toast.error(handleApiError(e, 'A resposta não chegou. Confira na gaveta antes de tocar de novo.'), 9000);
    } finally {
      ocupada.current = false;
      setParada(false);
    }
  };

  const g = estado.tipo === 'pronto' ? estado.g : null;
  const tocar = (b: Botao, linha: LinhaDaGaveta | null = null) => {
    if (!g || ocupada.current) return;
    if (b.fazer === 'pedir') return void direto(() => apiSaude.pedir(g.id));
    if (b.fazer === 'nao_trocar' && b.alvo) return void direto(() => apiSaude.trocar(g.id, { versao: g.versao, entrega: b.alvo as string, motivo: null }));
    if (b.fazer === 'ver_papel' && b.alvo) return void verPapel(g.id, b.alvo);
    setAberto({ fazer: b.fazer, alvo: b.alvo, linha });
  };

  let corpo: React.ReactNode;
  if (estado.tipo === 'lendo')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando a pessoa…
        </p>
        <SkeletonList rows={5} />
      </div>
    );
  else if (estado.tipo !== 'pronto')
    corpo = (
      <div role="alert" className="space-y-3 text-sm">
        <p className="break-words">{estado.msg}</p>
        {estado.tipo === 'erro' && (
          <Button type="button" variant="outline" onClick={carregar}>
            Tentar de novo
          </Button>
        )}
      </div>
    );
  else {
    const { topo, soLe, exame, treinos, equipamento, esperando, dialogos } = estado.g;
    // O treino que a função não pede e a pessoa fez também se anota: quem cobre a cozinha aprende o moedor.
    const outroTreino = dialogos?.treino.treinos.some((t) => !treinos.some((l) => l.chave === `treino:${t.treino}`));
    corpo = (
      <div id={CORPO} tabIndex={-1} className="space-y-4 focus:outline-none" data-pessoa={estado.g.id}>
        <p className="break-words text-sm">{[estado.g.funcao, estado.g.loja].filter(Boolean).join(' · ')}</p>
        <Faixa tom={topo.tom} titulo={topo.titulo}>
          {topo.texto}
        </Faixa>
        {soLe && <Faixa tom="info">{soLe}</Faixa>}
        {esperando && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-secondary p-3 text-sm">
            <p className="min-w-0 flex-1 basis-52 break-words">{esperando.texto}</p>
            {esperando.botao && (
              <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" disabled={parada} onClick={() => tocar(esperando.botao as Botao)}>
                {esperando.botao.rotulo}
              </Button>
            )}
          </div>
        )}
        <Secao titulo="O exame">
          <div className="space-y-3 text-sm">
            {exame.dados.length > 0 && <ListaDePares pares={exame.dados.map((d) => ({ nome: d.rotulo, valor: d.valor, nota: d.sub }))} />}
            {exame.mudanca && <Linhas linhas={[exame.mudanca]} parada={parada} aoTocar={tocar} />}
            {exame.anotados.length > 0 && (
              <div>
                <h4 className="mb-2 font-semibold">O que está anotado</h4>
                <Linhas linhas={exame.anotados} parada={parada} aoTocar={tocar} />
              </div>
            )}
            <Dica>Só datas. O atestado fica com quem cuida dos exames.</Dica>
          </div>
        </Secao>
        {(treinos.length > 0 || outroTreino) && (
          <Secao titulo="Os treinos">
            <div className="space-y-2 text-sm">
              {treinos.length > 0 && <Linhas linhas={treinos} parada={parada} aoTocar={tocar} />}
              {outroTreino && (
                <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" disabled={parada} onClick={() => setAberto({ fazer: 'treino', alvo: null, linha: null })}>
                  Registrar outro treino
                </Button>
              )}
            </div>
          </Secao>
        )}
        {equipamento.length > 0 && (
          <Secao titulo="O equipamento">
            <div className="space-y-3 text-sm">
              <Linhas linhas={equipamento} parada={parada} aoTocar={tocar} />
              <Dica>Quem escolhe o equipamento é o programa de riscos. O CA é o número da etiqueta: sem ele, não vale como proteção.</Dica>
            </div>
          </Secao>
        )}
      </div>
    );
  }

  const Dialogo = aberto && DIALOGOS[aberto.fazer];
  return (
    <>
      <Gaveta
        titulo={g?.nome ?? 'Pessoa'}
        aoFechar={aoFechar}
        media
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {g?.pe.map((b) => (
              <Button key={b.rotulo} type="button" variant={b.destaque ? 'default' : 'outline'} className={BOTAO_DO_PE} disabled={parada} onClick={() => tocar(b)}>
                {b.rotulo}
              </Button>
            ))}
          </>
        }
      >
        {corpo}
      </Gaveta>
      {g?.dialogos && aberto && Dialogo && (
        <Dialogo key={`${aberto.fazer}:${aberto.alvo ?? ''}`} g={g} d={g.dialogos} alvo={aberto.alvo} linha={aberto.linha} voltarPara={CORPO} aoFechar={() => setAberto(null)} aoGravar={gravou} aoErro={naoVale} />
      )}
      {aberto?.fazer === 'marcar' && (
        <MarcarNaClinica
          pessoas={[id]}
          voltarPara={CORPO}
          aoFechar={() => setAberto(null)}
          aoMudar={() => {
            aoMudar();
            carregar();
          }}
        />
      )}
    </>
  );
}
