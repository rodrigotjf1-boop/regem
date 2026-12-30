'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAcidentes } from '@/lib/api-saude-acidentes';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { O_QUE_NAO_FICA, type AnotadoNoCaso, type BotaoDoCaso, type CasoNaTela, type LinhaNoCaso } from '@/lib/saude-acidentes';
import { toast } from '@/lib/toast';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa, Fontes, ListaDePares, Quadro, TopoDeDentro } from '@/components/prazos-pessoas/pecas';
import { doErro } from '@/components/prazos-pessoas/use-envio';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { abrirEmOutraAba, Dica, Linhas } from '../pecas';
import { PorQueAconteceu } from './a-causa';
import { CORPO_DO_CASO, rotaNoCaso, type NoCaso, type PropsNoCaso } from './comum';
import { DialogoDaFicha } from './dialogo-da-ficha';
import { AcaoDoCaso, CopiaDoPapel, DesfazerCaso, DesfazerNumero, DialogoDaFoto, DialogoDoAfastamento, DialogoDoEquipamento, DialogoDoNumero, RecadoDoCaso, TirarFoto } from './dialogos-do-caso';
import { MandarAoContador } from './mandar-ao-contador';

// UM ACIDENTE, do começo ao fim (protótipo `mockups/regem-saude-e-seguranca.html`, "Alguém se machucou"): o que fazer agora no alto, os prazos
// com a lei, a ficha, o que foi ao contador e o que mudou depois. O momento, as frases e os botões chegam prontos do servidor. A tela só diz
// "comunicado" quando ele tem o número, e o Regem não envia nada ao governo.

/** `fora`: o caso não é de quem abriu, ou o presidente fechou os acidentes. Tentar de novo não muda nada. */
type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string; fora: boolean } | { tipo: 'pronto'; c: CasoNaTela; velha?: string };
/** `c`: o caso com que o diálogo abriu. */
type Aberto = { fazer: NoCaso; alvo: string | null; linha: LinhaNoCaso | null; c: CasoNaTela } | null;

const DIALOGOS: Partial<Record<NoCaso, (p: PropsNoCaso) => React.ReactNode>> = {
  ficha: DialogoDaFicha,
  equipamento: DialogoDoEquipamento,
  foto: DialogoDaFoto,
  tirar_foto: TirarFoto,
  afastamento: DialogoDoAfastamento,
  mandar: MandarAoContador,
  ver_papel: CopiaDoPapel,
  numero: DialogoDoNumero,
  desfazer_numero: DesfazerNumero,
  recado: RecadoDoCaso,
  causa: PorQueAconteceu,
  acao_nova: AcaoDoCaso,
  desfazer: DesfazerCaso,
};
/** A recusa que diz que o que estava na tela não é mais assim. */
const MUDOU = new Set(['CASO_MUDOU', 'CASO_DESFEITO', 'JA_COMUNICADO', 'AFASTAMENTO_FORA', 'FOTOS_DEMAIS', 'LOJA_MUDOU']);
/** A mensagem ainda está saindo: a tela lê de novo algumas vezes, e depois espera a pessoa. */
const RELER_EM = [6_000, 15_000, 40_000] as const;

export function OCaso({ id, aoVoltar, aoVerLoja }: { id: string; aoVoltar: () => void; aoVerLoja: (loja: string) => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [dialogo, setDialogo] = useState<Aberto>(null);
  const [vez, setVez] = useState(0);
  const ler = useRef(soAMaisNova()).current;
  const saindo = useRef<ReturnType<typeof setTimeout>[]>([]);
  const parar = useCallback(() => {
    saindo.current.forEach(clearTimeout);
    saindo.current = [];
  }, []);

  useEffect(() => {
    void ler(
      () => apiAcidentes.ver(id),
      (c) => setEstado({ tipo: 'pronto', c }),
      (e) => {
        const msg = handleApiError(e, 'Não consegui abrir este caso agora. Nada mudou.');
        // A releitura que falhou de passagem não apaga o que já estava na tela.
        const fora = e instanceof ApiError && (e.status === 404 || e.status === 403);
        setEstado((antes) => (antes.tipo === 'pronto' && falhaDePassagem(e) ? { ...antes, velha: msg } : { tipo: 'erro', msg, fora }));
      },
    );
    return () => ler.invalidar();
  }, [ler, id, vez]);
  useEffect(() => parar, [parar]);
  const recarregar = useCallback(() => setVez((n) => n + 1), []);
  const mostrar = (c: CasoNaTela) => {
    ler.invalidar();
    setEstado({ tipo: 'pronto', c });
  };

  const gravou = (r: Pick<AnotadoNoCaso, 'feito'> & Partial<Pick<AnotadoNoCaso, 'pendente' | 'caso'>>) => {
    setDialogo(null);
    toast.success(r.feito);
    // O caso aberto por engano sai da vista de quem não é o presidente.
    if (r.caso === null) return aoVoltar();
    if (r.caso) mostrar(r.caso);
    else recarregar();
    parar();
    if (r.pendente) saindo.current = RELER_EM.map((ms) => setTimeout(() => document.visibilityState === 'visible' && recarregar(), ms));
  };
  /** O que se via não vale mais: a tela mostra o caso de agora. O resto fica escrito no diálogo. */
  const naoVale = (e: ApiError): boolean => {
    if (e.status !== 404 && !(e.code && MUDOU.has(e.code))) return false;
    setDialogo(null);
    toast.error(handleApiError(e, 'Este caso mudou depois que você abriu. Confira de novo.'), 9000);
    const { caso } = doErro<{ caso: CasoNaTela }>(e);
    if (caso) mostrar(caso);
    else recarregar();
    return true;
  };

  const c = estado.tipo === 'pronto' ? estado.c : null;
  const tocar = (b: Pick<BotaoDoCaso, 'fazer' | 'alvo'>, linha: LinhaNoCaso | null) => {
    if (!c) return;
    if (b.fazer === 'abrir_loja') return aoVerLoja(c.loja.id);
    if (b.fazer === 'ver_foto') return void (b.alvo && abrirEmOutraAba(() => apiAcidentes.foto(c.id, b.alvo as string)));
    setDialogo({ fazer: b.fazer, alvo: b.alvo, linha, c });
  };
  const Dialogo = dialogo && DIALOGOS[dialogo.fazer];

  return (
    <div className="space-y-4">
      <TopoDeDentro caminho={c ? `Acidentes › ${c.nome}` : 'Acidentes'} voltar="Voltar aos acidentes" aoVoltar={aoVoltar}>
        {c?.sub}
      </TopoDeDentro>
      {estado.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando o caso…
          </p>
          <SkeletonList rows={6} />
        </div>
      )}
      {estado.tipo === 'erro' && (
        <Card className="p-4">
          {estado.fora ? (
            <p role="alert" className="break-words text-sm">
              {estado.msg}
            </p>
          ) : (
            <Falhou msg={estado.msg} tentar={recarregar} />
          )}
        </Card>
      )}
      {estado.tipo === 'pronto' && estado.velha && (
        <Card className="p-3">
          <Falhou msg={`${estado.velha} O que está aqui é da leitura de antes.`} tentar={recarregar} />
        </Card>
      )}
      {c && <Corpo c={c} aoTocar={tocar} />}
      {dialogo && Dialogo && (
        <Dialogo
          key={`${dialogo.fazer}:${dialogo.alvo ?? ''}`}
          c={dialogo.c}
          alvo={dialogo.alvo}
          linha={dialogo.linha}
          voltarPara={CORPO_DO_CASO}
          aoFechar={() => setDialogo(null)}
          aoGravar={gravou}
          aoErro={naoVale}
          aoAbrir={(fazer) => setDialogo((a) => a && { ...a, fazer, alvo: null, linha: null })}
        />
      )}
    </div>
  );
}

function Corpo({ c, aoTocar }: { c: CasoNaTela; aoTocar: (b: Pick<BotaoDoCaso, 'fazer' | 'alvo'>, l: LinhaNoCaso | null) => void }) {
  const linhas = { parada: false, aoTocar, rotaDe: rotaNoCaso };
  return (
    <div id={CORPO_DO_CASO} tabIndex={-1} className="space-y-4 focus:outline-none" data-caso={c.id} data-momento={c.momento}>
      <Faixa tom={c.faixa.tom} titulo={c.faixa.titulo}>
        {c.faixa.texto}
      </Faixa>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          {c.fazer.length > 0 && (
            <Quadro titulo="O que fazer agora">
              <Linhas linhas={c.fazer} {...linhas} />
            </Quadro>
          )}
          <Quadro titulo="Os prazos">
            <Linhas linhas={c.prazos.linhas} {...linhas} />
            <Dica>{c.prazos.dica}</Dica>
            <Fontes fontes={c.prazos.fontes} />
          </Quadro>
          {c.papeis.length > 0 && (
            <Quadro titulo="Mandado ao contador">
              <Linhas linhas={c.papeis} {...linhas} />
            </Quadro>
          )}
          {c.acoes.linhas.length > 0 && (
            <Quadro titulo="O que muda na loja">
              <p className="break-words text-sm">{c.acoes.conta}</p>
              <Linhas linhas={c.acoes.linhas} {...linhas} />
              <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" onClick={() => aoTocar({ fazer: 'abrir_loja', alvo: null }, null)}>
                Ver as ações da loja
              </Button>
            </Quadro>
          )}
        </div>
        <div className="space-y-4">
          <Quadro titulo="A ficha">
            <ListaDePares pares={c.ficha.dados.map((d) => ({ nome: d.rotulo, valor: d.valor, nota: d.sub }))} />
            {c.ficha.fotos.length > 0 && <Fotos c={c} aoTocar={aoTocar} />}
            {c.ficha.botoes.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {c.ficha.botoes.map((b) => (
                  <Button key={b.rotulo} type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" onClick={() => aoTocar(b, null)}>
                    {b.rotulo}
                  </Button>
                ))}
              </div>
            )}
          </Quadro>
          <Quadro titulo="O que não fica aqui">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {O_QUE_NAO_FICA.map((t) => (
                <li key={t} className="break-words">
                  {t}
                </li>
              ))}
            </ul>
          </Quadro>
        </div>
      </div>
    </div>
  );
}

function Fotos({ c, aoTocar }: { c: CasoNaTela; aoTocar: (b: Pick<BotaoDoCaso, 'fazer' | 'alvo'>, l: LinhaNoCaso | null) => void }) {
  return (
    <ul className="divide-y divide-border text-sm" aria-label="Fotos do lugar">
      {c.ficha.fotos.map((f, i) => (
        <li key={f.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 first:pt-0 last:pb-0">
          <span className="min-w-0 flex-1 basis-40">
            <b className="block">Foto {i + 1}</b>
            <span className={`block break-words ${texto2}`}>{f.sub}</span>
          </span>
          <span className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" className="min-h-10" aria-label={`Ver a foto ${i + 1}`} onClick={() => aoTocar({ fazer: 'ver_foto', alvo: f.id }, null)}>
              Ver
            </Button>
            {c.podeGravar && (
              <Button type="button" variant="outline" size="sm" className="min-h-10" aria-label={`Apagar a foto ${i + 1}`} onClick={() => aoTocar({ fazer: 'tirar_foto', alvo: f.id }, null)}>
                Apagar
              </Button>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
