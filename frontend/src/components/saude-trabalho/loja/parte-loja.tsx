'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiLoja } from '@/lib/api-saude-loja';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { AnotadoNaLoja, BotaoDaLoja, FazerNaLoja, ItemNaTela, LinhaDaLoja, LojaNaTela } from '@/lib/saude-loja';
import type { Mandado } from '@/lib/saude-trabalho';
import { toast } from '@/lib/toast';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa, Quadro, SeloDoPrazo } from '@/components/prazos-pessoas/pecas';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroSelect, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dica, FonteDaRegra, Linhas, abrirEmOutraAba } from '../pecas';
import { TextoPronto } from '../texto-pronto';
import { CORPO_DO_ITEM, rotaNaLoja, TITULO_DA_LOJA, type PropsNaLoja } from './comum';
import { DesfazerNomeacao, DialogoDaNomeacao, DialogoDoTreinoDaPrevencao } from './dialogos-da-prevencao';
import { DialogoDoTreinoDaMaquina, EntraramNaCamara, FotoDaSaida, LiberarTexto } from './dialogos-do-dia';
import { DesfazerPrograma, DialogoDaAcaoFeita, DialogoDaAcaoNova, DialogoDoPrograma, TirarAcao } from './dialogos-do-programa';
import { GavetaDoItem } from './gaveta-do-item';

// PESSOAS › SAÚDE E SEGURANÇA › LOJA (protótipo `mockups/regem-saude-e-seguranca.html`, "A loja"; SST-8 a SST-11): o que é da loja, e não de
// uma pessoa. Cada item abre uma gaveta; as ações do programa ficam à vista, porque são elas que atrasam. Os itens, os selos, as frases e os
// botões chegam prontos do servidor, com a régua de quem olha, e cada gravação devolve a loja como ficou.

type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; l: LojaNaTela; velha?: string };
type Aberto = { fazer: FazerNaLoja; alvo: string | null; linha: LinhaDaLoja | null } | null;
type Resposta = { feito: string; loja?: LojaNaTela };

const EscreverAQuemFez = ({ d, voltarPara, aoFechar }: PropsNaLoja) =>
  d.escrever && <TextoPronto titulo={d.escrever.titulo} texto={d.escrever.texto} voltarPara={voltarPara} aoFechar={aoFechar} />;

const DIALOGOS: Partial<Record<FazerNaLoja, (p: PropsNaLoja) => React.ReactNode>> = {
  revisto: DialogoDoPrograma,
  escrever: EscreverAQuemFez,
  desfazer_programa: DesfazerPrograma,
  acao_nova: DialogoDaAcaoNova,
  acao_feita: DialogoDaAcaoFeita,
  desfazer_acao: TirarAcao,
  treino: DialogoDoTreinoDaMaquina,
  nomear: DialogoDaNomeacao,
  treino_prevencao: DialogoDoTreinoDaPrevencao,
  desfazer_nomeacao: DesfazerNomeacao,
  entraram: EntraramNaCamara,
  liberar_texto: LiberarTexto,
  ver_foto_da_saida: FotoDaSaida,
};
/** O que vai no toque, sem diálogo: nada disso tira ou muda o que já estava anotado. */
const DIRETOS: Partial<Record<FazerNaLoja, (l: LojaNaTela, alvo: string, pedido: string) => Promise<AnotadoNaLoja | Mandado>>> = {
  pedir_nomeacao: (_, pessoa) => apiSaude.pedir(pessoa),
  desistir_texto: (l, id) => apiLoja.decidirTexto(l.loja.id, id, 'desistiu'),
  sairam: (l, id) => apiLoja.sairam(l.loja.id, id),
  pedir_foto: (l) => apiLoja.pedirFoto(l.loja.id),
  criar_item: (l) => apiLoja.saidaTodoDia(l.loja.id, true),
  parar_item: (l) => apiLoja.saidaTodoDia(l.loja.id, false),
  publicar: (l, _, pedido) => apiLoja.publicar(l.loja.id, { versao: l.versao, pedido }),
  lembrar: (l, id) => apiLoja.lembrar(l.loja.id, id),
  vistoria: (l) => apiLoja.vistoria(l.loja.id),
};
/** A recusa que diz que o que estava na tela não é mais assim. */
const MUDOU = new Set(['LOJA_MUDOU', 'JA_FEITA', 'FOTO_JA_GUARDADA', 'COMISSAO', 'SEM_CAMARA', 'JA_ESTA_DENTRO', 'PESSOA_MUDOU', 'JA_SAIU', 'PESSOA_FORA_DA_LOJA', 'NADA_ESPERA']);

/** `inicial`: a loja do link, ou a do acidente de que a pessoa veio. */
export function ParteLoja({ inicial }: { inicial: string | null }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  /** Vazia: a do acesso de quem abriu, ou a primeira. */
  const [pedida, setPedida] = useState(inicial ?? '');
  const [vez, setVez] = useState(0);
  const [aberta, setAberta] = useState<string | null>(null);
  const [dialogo, setDialogo] = useState<Aberto>(null);
  const direto = useEnvio();
  const ler = useRef(soAMaisNova()).current;
  // As lojas da última leitura boa: a escolha continua na tela quando uma leitura falha.
  const [lojas, setLojas] = useState<LojaNaTela['lojas']>([]);

  const mostrar = useCallback((l: LojaNaTela) => {
    setEstado({ tipo: 'pronto', l });
    // O item que a gravação resolveu de vez sai da lista, e a gaveta dele fecha.
    setAberta((chave) => (chave && l.itens.some((x) => x.chave === chave) ? chave : null));
  }, []);
  useEffect(() => {
    void ler(
      () => apiLoja.ver(pedida || undefined),
      (l) => {
        setLojas(l.lojas);
        mostrar(l);
      },
      (e) => {
        // A loja do link que esta pessoa não vê: fica a dela.
        if (e instanceof ApiError && e.status === 404 && pedida) return setPedida('');
        const msg = handleApiError(e, 'Não consegui abrir a loja agora. Nada mudou.');
        // A releitura que falhou de passagem não apaga o que já estava na tela.
        setEstado((antes) => (antes.tipo === 'pronto' && falhaDePassagem(e) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
    );
    return () => ler.invalidar();
  }, [ler, mostrar, pedida, vez]);
  const recarregar = useCallback(() => setVez((n) => n + 1), []);
  const escolher = (id: string) => {
    setEstado({ tipo: 'lendo' });
    setAberta(null);
    setDialogo(null);
    setPedida(id);
  };

  const gravou = (r: Resposta | Mandado, aviso?: string) => {
    setDialogo(null);
    if ('mandou' in r && !r.mandou) toast.error(r.feito, 9000);
    else toast.success(r.feito);
    if (aviso) toast.error(aviso, 9000);
    ler.invalidar();
    if ('loja' in r && r.loja) mostrar(r.loja);
    else recarregar();
  };
  /** O que se via não vale mais: a tela mostra a loja de agora. O resto fica escrito no diálogo. */
  const naoVale = (e: ApiError): boolean => {
    if (e.status !== 404 && !(e.code && MUDOU.has(e.code))) return false;
    setDialogo(null);
    toast.error(handleApiError(e, 'Isto mudou depois que você abriu. Confira de novo.'), 9000);
    const { loja } = doErro<{ loja: LojaNaTela }>(e);
    ler.invalidar();
    if (loja) mostrar(loja);
    else recarregar();
    return true;
  };

  const l = estado.tipo === 'pronto' ? estado.l : null;
  const tocar = (b: BotaoDaLoja, linha: LinhaDaLoja | null) => {
    if (!l || direto.enviando) return;
    direto.setErro('');
    const jaFaz = DIRETOS[b.fazer];
    if (jaFaz) return void direto.mandar([b.fazer, b.alvo, l.versao], (pedido) => jaFaz(l, b.alvo ?? '', pedido), gravou, naoVale);
    if (b.fazer === 'ver_foto' && b.alvo) return void abrirEmOutraAba(() => apiLoja.foto(l.loja.id, b.alvo as string));
    setDialogo({ fazer: b.fazer, alvo: b.alvo, linha });
  };

  let corpo: React.ReactNode;
  if (estado.tipo === 'lendo')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando a loja…
        </p>
        <SkeletonList rows={6} />
      </div>
    );
  else if (estado.tipo === 'erro')
    corpo = (
      <Card className="p-4">
        <Falhou msg={estado.msg} tentar={recarregar} />
      </Card>
    );
  else {
    const { faixa, itens, acoes, cresce } = estado.l;
    corpo = (
      <div className="space-y-4" data-loja={estado.l.loja.id}>
        {estado.velha && (
          <Card className="p-3">
            <Falhou msg={`${estado.velha} O que está aqui é da leitura de antes.`} tentar={recarregar} />
          </Card>
        )}
        <Faixa tom={faixa.tom} titulo={faixa.titulo}>
          {faixa.texto}
        </Faixa>
        <Quadro titulo="O que a loja precisa ter">
          <ul className="divide-y divide-border text-sm">
            {itens.map((x) => (
              <LinhaDoItem key={x.chave} x={x} aoAbrir={() => setAberta(x.chave)} />
            ))}
          </ul>
        </Quadro>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <Quadro titulo="As ações do programa de riscos">
            <div className="space-y-3 text-sm">
              <p className="break-words">{acoes.conta}</p>
              {acoes.linhas.length > 0 && <Linhas linhas={acoes.linhas} parada={direto.enviando} aoTocar={tocar} />}
              {acoes.nova && (
                <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => tocar(acoes.nova as BotaoDaLoja, null)}>
                  {acoes.nova.rotulo}
                </Button>
              )}
            </div>
          </Quadro>
          <Quadro titulo="Quando a equipe cresce">
            <div className="space-y-3 text-sm">
              <p className="break-words">{cresce.texto}</p>
              <Linhas linhas={cresce.linhas} parada={direto.enviando} aoTocar={tocar} />
              <Dica>{cresce.dica}</Dica>
              {cresce.fonte && <FonteDaRegra f={cresce.fonte} />}
            </div>
          </Quadro>
        </div>
      </div>
    );
  }

  const item = l?.itens.find((x) => x.chave === aberta);
  const Dialogo = dialogo && DIALOGOS[dialogo.fazer];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 id={TITULO_DA_LOJA} tabIndex={-1} className="break-words font-display text-xl font-bold outline-none">
            {l?.loja.nome ?? 'A loja'}
          </h2>
          <p className={`max-w-3xl break-words text-sm ${texto2}`}>
            O que é da loja, e não de uma pessoa: o programa de riscos, quem cuida da prevenção, as máquinas, a saída livre e o aviso no mural.
          </p>
        </div>
        {lojas.length > 1 && (
          <FiltroSelect id="saude-qual-loja" rotulo="Loja" opcoes={lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={l?.loja.id ?? pedida} aoMudar={escolher} />
        )}
      </div>
      {corpo}
      {item && l && (
        <GavetaDoItem
          key={item.chave}
          item={item}
          loja={l.loja.nome}
          parada={direto.enviando}
          erro={direto.erro}
          aoTocar={tocar}
          aoFechar={() => {
            direto.setErro('');
            setAberta(null);
          }}
        />
      )}
      {l?.dialogos && dialogo && Dialogo && (
        <Dialogo
          key={`${dialogo.fazer}:${dialogo.alvo ?? ''}`}
          l={l}
          d={l.dialogos}
          alvo={dialogo.alvo}
          linha={dialogo.linha}
          voltarPara={item ? CORPO_DO_ITEM : TITULO_DA_LOJA}
          aoFechar={() => setDialogo(null)}
          aoGravar={gravou}
          aoErro={naoVale}
        />
      )}
    </div>
  );
}

/** Um item: o nome, a frase, o selo e "Ver". */
function LinhaDoItem({ x, aoAbrir }: { x: ItemNaTela; aoAbrir: () => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0" data-linha={x.chave}>
      <div className="min-w-0 flex-1 basis-56">
        <b className="block break-words">{x.nome}</b>
        <span className={`block break-words ${texto2}`}>{x.sub}</span>
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <SeloDoPrazo tom={x.tom}>{x.selo}</SeloDoPrazo>
        <Button type="button" size="sm" variant="outline" className="min-h-10" aria-label={`Ver: ${x.nome}`} onClick={aoAbrir}>
          Ver
        </Button>
      </div>
    </li>
  );
}
