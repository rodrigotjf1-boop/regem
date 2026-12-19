'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiEsocial, type AjustesDoEsocialResposta, type MudancaDosAjustesDoEsocial } from '@/lib/api-esocial';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chave } from '@/components/ui/chave';
import { Selo, texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { SkeletonList } from '@/components/ui/skeleton';
import { useSairSemSalvar } from '@/components/ui/ajustes';
import { dataHoraLonga, dataLonga } from '@/components/admissao/textos';
import { FaixaDoEsocial } from './faixa-do-esocial';
import { DadosDaContabilidade } from './dados-da-contabilidade';
import { ProcuracaoPassoAPasso } from './procuracao-passo-a-passo';

// O grupo "eSocial" em Pessoas › Contratação › Ajustes (frente 2 da contratação, mig 585; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "eSocial", parte 2). O envio pelo Regem nasce desligado e só liga com os 3
// itens prontos (a procuração no e-CAC CONFERIDA pela DMS, os dados da contabilidade e o teste na produção restrita feito pela
// DMS) — a regra é do servidor (`ck_esocial_empresa_ligado` e `gravarAjustes`); a tela mostra o que falta. Só o presidente
// muda (o servidor confere de novo); o gerente vê. A página de Contratação (B2) só monta, sem propriedades.

/** "a, b e c". */
const juntar = (l: string[]) => (l.length <= 1 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

type Estado = { tipo: 'carregando' } | { tipo: 'pronto'; dados: AjustesDoEsocialResposta } | { tipo: 'aviso'; texto: string } | { tipo: 'erro'; motivo: string };

export function AjustesDoEsocial() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    void ler(
      () => apiEsocial.ajustes(),
      (dados) => setEstado({ tipo: 'pronto', dados }),
      (e) => {
        // Sem a permissão "Admissões" ou com o módulo "Contratação" desligado: a tela diz o porquê, não é falha (V37).
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setEstado({ tipo: 'aviso', texto: e.message });
        else setEstado({ tipo: 'erro', motivo: e instanceof Error ? e.message : '' });
      },
    );
  }, [ler]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  if (estado.tipo === 'carregando') return <SkeletonList rows={3} />;
  if (estado.tipo === 'aviso')
    return (
      <Card className="p-5 text-sm">
        <p className="m-0">
          <b>eSocial · </b>
          {estado.texto}
        </p>
      </Card>
    );
  if (estado.tipo === 'erro')
    return (
      <Card className="space-y-3 border-l-4 border-l-destructive p-5 text-sm">
        <p role="alert" className="m-0">
          Não deu para ler os ajustes do eSocial agora. Nada se perdeu.
          {estado.motivo ? <span className={`block ${texto2}`}>{estado.motivo}</span> : null}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={carregar}>
          Tentar de novo
        </Button>
      </Card>
    );
  return <AjustesDoEsocialTela dados={estado.dados} aoMudar={(dados) => setEstado({ tipo: 'pronto', dados })} />;
}

function AjustesDoEsocialTela({ dados, aoMudar }: { dados: AjustesDoEsocialResposta; aoMudar: (d: AjustesDoEsocialResposta) => void }) {
  const [ligar, setLigar] = useState(dados.envioLigado);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [aberta, setAberta] = useState<'procuracao' | 'dados' | null>(null);
  const vez = useRef(false);
  const pendente = ligar !== dados.envioLigado;
  const saida = useSairSemSalvar(pendente ? 1 : 0);

  // A resposta nova do servidor (depois de salvar ou de outra ação) vira o "gravado": a chave volta a ele.
  useEffect(() => {
    setLigar(dados.envioLigado);
  }, [dados.envioLigado]);

  /** Uma ação por vez; `true` = gravado. */
  async function gravar(passo: () => Promise<AjustesDoEsocialResposta>, ok: string): Promise<boolean> {
    if (vez.current) return false;
    vez.current = true;
    try {
      const r = await passo();
      aoMudar(r);
      setErro('');
      toast.success(ok);
      return true;
    } catch (e) {
      const msg = e instanceof Error && e.message ? e.message : 'Não deu certo. Tente de novo.';
      toast.error(msg);
      return false;
    } finally {
      vez.current = false;
    }
  }

  async function salvar() {
    setSalvando(true);
    const ok = await gravar(() => apiEsocial.gravarAjustes({ envioLigado: ligar }), ligar ? 'Envio da admissão ligado.' : 'Envio da admissão desligado.');
    if (!ok) setErro('O servidor recusou. Veja o aviso.');
    setSalvando(false);
  }

  const p = dados.procuracao;
  const podeMexerNaChave = dados.podeMudar && (dados.envioLigado || dados.podeLigar);
  const selo = dados.envioLigado ? (pendente ? ['aviso', 'Desligado · falta salvar'] : ['ok', 'Ligado']) : pendente ? ['aviso', 'Ligado · falta salvar'] : ['neutro', 'Desligado'];

  return (
    <section className="space-y-3" aria-labelledby="esocial-ajustes-titulo">
      {dados.envioLigado ? (
        <FaixaDoEsocial tom="ok" titulo="Envio da admissão ligado">
          <span className="block">
            Desde {dataHoraLonga(dados.ligadoEm)}
            {dados.ligadoPorNome ? `, por ${dados.ligadoPorNome}` : ''}. Agora a gaveta de cada pessoa em Admissões mostra &quot;Conferir e enviar&quot;. A contabilidade continua com
            o mês, as férias, as mudanças do contrato e a saída.
          </span>
        </FaixaDoEsocial>
      ) : (
        <FaixaDoEsocial tom="info" titulo="Enquanto estiver desligado, a contabilidade envia a admissão">
          <span className="block">A loja lança o número do recibo na gaveta da pessoa, em Admissões. A primeira convocação continua travada até o recibo.</span>
        </FaixaDoEsocial>
      )}

      <Card className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h3 id="esocial-ajustes-titulo" className="m-0 font-display text-base font-bold">
            eSocial
          </h3>
          <Selo tom={selo[0] as 'ok' | 'aviso' | 'neutro'}>{selo[1]}</Selo>
        </div>

        <div className={`grid grid-cols-1 items-center gap-x-4 gap-y-1.5 border-b border-border px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto] ${pendente ? 'bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]' : ''}`}>
          <div className="min-w-0">
            <span id="esocial-chave-rotulo" className="text-sm font-semibold">
              Enviar a admissão ao eSocial pelo Regem
            </span>
            {pendente && <span className="sr-only"> (alterado, ainda não salvo)</span>}
            <span className={`block text-xs ${texto2}`}>
              O Regem envia o registro preliminar (S-2190) e a admissão (S-2200) de cada intermitente, assinados pela DMS. A contabilidade continua com o resto. Só o presidente liga
              e desliga.
            </span>
            {!dados.envioLigado && !dados.podeLigar && <span className="mt-0.5 block text-xs font-semibold">Liga quando os 3 itens abaixo estiverem prontos</span>}
          </div>
          <div className="md:justify-self-end" role="group" aria-labelledby="esocial-chave-rotulo">
            <Chave
              id="esocial-chave"
              ligada={ligar}
              rotulo={podeMexerNaChave ? 'Enviar a admissão ao eSocial pelo Regem' : 'Enviar a admissão ao eSocial pelo Regem (ainda não dá para mudar)'}
              ocupada={!podeMexerNaChave || salvando}
              aoMudar={setLigar}
            />
          </div>
        </div>

        <div className="space-y-2 border-b border-border px-4 py-3 text-sm">
          <b className="block">{dados.envioLigado || dados.podeLigar ? 'Os 3 itens do envio' : 'O que falta para ligar'}</b>
          <ul className="m-0 list-none space-y-3 p-0">
            <ItemParaLigar
              pronto={p.estado === 'conferida'}
              titulo="A procuração no e-CAC para a DMS"
              selo={p.estado === 'conferida' ? 'Pronto' : p.estado === 'informada' ? 'Conferindo' : null}
              acao={
                <Button type="button" variant="outline" size="sm" onClick={() => setAberta('procuracao')}>
                  Ver o passo a passo
                </Button>
              }
            >
              {p.estado === 'conferida'
                ? `Dada${p.informadaPorNome ? ` por ${p.informadaPorNome}` : ''}${p.informadaEm ? ` em ${dataLonga(p.informadaEm)}` : ''} e conferida pela DMS.`
                : p.estado === 'informada'
                  ? `${p.informadaPorNome ?? 'O presidente'} avisou que deu a procuração (${dataLonga(p.informadaEm)}). A DMS confere e mostra o resultado aqui.`
                  : 'Falta. O presidente dá uma vez, no e-CAC (o portal da Receita), só nos perfis do eSocial destes dois envios.'}
            </ItemParaLigar>
            <ItemParaLigar
              pronto={dados.dados.pronto}
              titulo="Os dados que só a contabilidade tem"
              selo={dados.dados.pronto ? 'Pronto' : null}
              acao={
                <Button type="button" variant="outline" size="sm" onClick={() => setAberta('dados')}>
                  {dados.podeMudar ? (dados.dados.pronto ? 'Mudar os dados' : 'Informar os dados') : 'Ver os dados'}
                </Button>
              }
            >
              {dados.dados.pronto
                ? `O estabelecimento, o cargo e o CBO de cada função e o CNPJ do sindicato, informados${dados.dados.informadosEm ? ` em ${dataLonga(dados.dados.informadosEm)}` : ''}. A matrícula vem na admissão de cada pessoa.`
                : `${dados.dados.informados.length ? `Já informados: ${juntar(dados.dados.informados)}. ` : ''}Faltam: ${juntar(dados.dados.faltam)}. A matrícula de cada pessoa a contabilidade informa na admissão dela.`}
            </ItemParaLigar>
            <ItemParaLigar pronto={dados.teste.estado === 'pronto'} titulo="O teste na produção restrita" selo={dados.teste.estado === 'pronto' ? 'Pronto' : 'Esperando'}>
              {dados.teste.estado === 'pronto'
                ? `Passou em ${dataLonga(dados.teste.em)}: um registro de teste aceito pelo ambiente de teste do eSocial.`
                : 'O ambiente de teste do eSocial. A DMS faz, com os dados da loja, depois dos dois itens de cima, e mostra o resultado aqui.'}
            </ItemParaLigar>
          </ul>
        </div>

        <div className="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <span className="text-sm font-semibold">Conferir antes de enviar</span>
            <span className={`block text-xs ${texto2}`}>Presidente ou gerente confere cada registro antes do envio: dado errado no registro é infração.</span>
          </div>
          <div className="md:justify-self-end">
            <Selo>Sempre · não dá para desligar</Selo>
          </div>
        </div>
      </Card>

      {pendente && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-foreground px-4 py-3 text-background shadow-lg">
          <span className="text-sm font-bold" role="status">
            1 alteração ainda não salva
            {erro && (
              <span className="block font-medium" role="alert">
                Não foi possível salvar: {erro}
              </span>
            )}
          </span>
          <span className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              className="border-background/50 bg-transparent text-background hover:bg-background/10 hover:text-background"
              disabled={salvando}
              onClick={() => {
                setLigar(dados.envioLigado);
                setErro('');
              }}
            >
              Descartar
            </Button>
            <Button type="button" disabled={salvando} onClick={() => void salvar()}>
              {salvando ? 'Salvando…' : 'Salvar'}
            </Button>
          </span>
        </div>
      )}

      {aberta === 'procuracao' && (
        <ProcuracaoPassoAPasso
          dados={dados}
          aoFechar={() => setAberta(null)}
          aoInformar={() => gravar(() => apiEsocial.informarProcuracao(), 'Avisado. A DMS confere a procuração e mostra o resultado aqui.')}
        />
      )}
      {aberta === 'dados' && (
        <DadosDaContabilidade
          dados={dados}
          aoFechar={() => setAberta(null)}
          aoGravar={(m: MudancaDosAjustesDoEsocial) => gravar(() => apiEsocial.gravarAjustes(m), 'Dados da contabilidade salvos.')}
        />
      )}

      {saida.destino && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={saida.ficar}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={saida.ficar}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={saida.sair}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">O liga/desliga do envio ao eSocial ainda não foi salvo. Se sair agora, a mudança se perde.</p>
        </Dialogo>
      )}
    </section>
  );
}

function ItemParaLigar({
  pronto,
  titulo,
  selo,
  acao,
  children,
}: {
  pronto: boolean;
  titulo: string;
  selo: string | null;
  acao?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className={`grid h-7 w-7 flex-none place-items-center rounded-full font-mono text-sm font-bold ${pronto ? 'bg-ok/15 text-foreground' : selo ? 'bg-secondary text-secondary-foreground' : 'bg-warn/15 text-foreground'}`}
      >
        {pronto ? '✓' : selo ? '…' : '!'}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="m-0">
          <span className="sr-only">{pronto ? 'Pronto: ' : 'Falta: '}</span>
          <b className="block">{titulo}</b>
          <span className={texto2}>{children}</span>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {selo && <Selo tom={pronto ? 'ok' : 'neutro'}>{selo}</Selo>}
          {acao}
        </div>
      </div>
    </li>
  );
}
