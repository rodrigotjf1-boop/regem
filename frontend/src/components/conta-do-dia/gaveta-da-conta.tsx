'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Faixa, MandarPeloWhatsapp, Secao } from '@/components/convocacao/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { baixarAnexo, nomeDoRecibo } from '@/lib/anexo-do-servidor';
import { ApiError } from '@/lib/api';
import { apiContaDoDia, reciboNaoSaiu, type BotaoDaConta, type ContaVista, type EnvioDoRecibo, type PreviaDoPagamento } from '@/lib/api-conta-do-dia';
import { agoraNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { DialogoCorrigir } from './dialogo-corrigir';
import { DialogoLancar } from './dialogo-lancar';
import { DialogoResponderDuvida } from './dialogo-responder-duvida';
import { FormularioDoPagamento } from './formulario-do-pagamento';
import { ReciboDaConta } from './recibo-da-conta';
import { CustoDaConta, FaltaDaMarcacao, HistoricoDaConta, InssDoMes, Parcelas, TurnoEMarcacoes, ValeDaConta } from './secoes-da-conta';
import { deQuem, duvidaEmAberto, tomDaConta } from './situacao';

// A CONTA DO DIA ABERTA (frente 3 da contratação, fase 8; protótipo `mockups/regem-contratacao-intermitente.html`, aba "Conta
// do dia", seção 2): o turno e as marcações, as parcelas, o INSS do mês, o vale, o custo, conferir, lançar o pagamento, o
// recibo e o histórico — como o servidor manda. O rodapé muda com a situação (C:190–204). Depois de cada ação a conta se relê; a
// releitura que falha guarda o que está na tela, avisa e DESLIGA as ações até a conta de agora chegar (V37, V64).

type Leitura = { tipo: 'carregando' } | { tipo: 'ok' } | { tipo: 'aviso'; texto: string } | { tipo: 'erro'; motivo: string };
type Formulario = { pagoEm: string; arquivo: File | null; erro: string | null };
type ComFormulario = ContaVista & { formulario: NonNullable<ContaVista['formulario']> };
type ComPagamento = ContaVista & { pagamento: NonNullable<ContaVista['pagamento']> };
type Ocupado = 'conferir' | 'previa' | 'mandar' | 'baixar' | 'comprovante' | null;

const EXTENSAO: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' };
const fraseDe = (e: unknown, padrao: string) => (e instanceof Error && e.message ? e.message : padrao);

export function GavetaDaConta({ id, aoFechar, aoMudar }: { id: string; aoFechar: () => void; aoMudar: () => void }) {
  const [c, setC] = useState<ContaVista | null>(null);
  const [leitura, setLeitura] = useState<Leitura>({ tipo: 'carregando' });
  /** Uma ação passou e a conta de agora ainda não chegou: as ações esperam. */
  const [defasada, setDefasada] = useState(false);
  /** A recusa do servidor, à vista na gaveta (ela some na ação seguinte). */
  const [recado, setRecado] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<Ocupado>(null);
  const [form, setForm] = useState<Formulario | null>(null);
  const [previa, setPrevia] = useState<PreviaDoPagamento | null>(null);
  const [envio, setEnvio] = useState<EnvioDoRecibo | null>(null);
  const [corrigindo, setCorrigindo] = useState(false);
  const [respondendo, setRespondendo] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const formularioAberto = !!form;
  const avisos = useRef<HTMLDivElement>(null);
  const temAviso = leitura.tipo === 'erro' || !!recado;

  const carregar = useCallback(() => {
    setLeitura({ tipo: 'carregando' });
    void ler(
      () => apiContaDoDia.ver(id),
      (conta) => {
        setC(conta);
        setLeitura({ tipo: 'ok' });
        setDefasada(false);
        if (conta.situacao !== 'conferida') setForm(null);
      },
      (e) => {
        if (e instanceof ApiError && [403, 404].includes(e.status)) {
          setC(null);
          setLeitura({ tipo: 'aviso', texto: e.message });
        } else setLeitura({ tipo: 'erro', motivo: fraseDe(e, '') });
      },
    );
  }, [ler, id]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  // O formulário abre no meio da gaveta: o foco vai ao 1º campo, e a gaveta rola até ele.
  useEffect(() => {
    if (formularioAberto) document.getElementById('conta-pago-em')?.focus();
  }, [formularioAberto]);

  // A recusa e a falha ficam no alto, e quem está no formulário está lá embaixo: a gaveta rola até o aviso.
  useEffect(() => {
    if (temAviso) avisos.current?.scrollIntoView({ block: 'center' });
  }, [temAviso, recado]);

  const mudou = useCallback(() => {
    setDefasada(true);
    carregar();
    aoMudar();
  }, [carregar, aoMudar]);

  /** A conta mudou no meio (ou já não aceita a ação): a frase do servidor fica à vista e a conta se relê. */
  const recusar = (frase: string) => {
    setPrevia(null);
    setCorrigindo(false);
    setRespondendo(null);
    setRecado(frase);
    mudou();
  };
  const falhou = (e: unknown, padrao: string) => {
    if (e instanceof ApiError && [404, 409].includes(e.status)) recusar(e.message);
    else toast.error(fraseDe(e, padrao));
  };
  const agir = async (qual: Exclude<Ocupado, null>, acao: () => Promise<void>, padrao: string) => {
    setOcupado(qual);
    setRecado(null);
    try {
      await acao();
    } catch (e) {
      falhou(e, padrao);
    } finally {
      setOcupado(null);
    }
  };

  const conferir = (conta: ContaVista) =>
    agir(
      'conferir',
      async () => {
        await apiContaDoDia.conferir(id, conta.versao);
        toast.success('Conta conferida. Falta lançar o pagamento.');
        mudou();
      },
      'Não deu para conferir a conta. Tente de novo.',
    );

  async function lerPrevia(f: Formulario) {
    if (!f.pagoEm || !f.arquivo) {
      setForm({ ...f, erro: !f.pagoEm ? 'Informe quando a loja pagou.' : 'Anexe o comprovante do Pix (PDF ou foto).' });
      return;
    }
    setOcupado('previa');
    setRecado(null);
    setForm({ ...f, erro: null });
    try {
      setPrevia(await apiContaDoDia.previa(id, f.pagoEm));
    } catch (e) {
      if (e instanceof ApiError && [404, 409].includes(e.status)) recusar(e.message);
      else setForm({ ...f, erro: fraseDe(e, 'Não deu para ler o INSS do mês. Tente de novo.') });
    } finally {
      setOcupado(null);
    }
  }

  const reciboMandado = (r: EnvioDoRecibo, feito: string) => {
    setEnvio(r);
    if (reciboNaoSaiu(r)) toast.info(`${feito} O recibo não saiu pelo WhatsApp da loja.`);
    else toast.success(`${feito} O recibo foi ao WhatsApp ${c ? deQuem(c.pessoa.primeiroNome, c.pessoa.sexo) : 'da pessoa'}.`);
    mudou();
  };

  const mandarDeNovo = () =>
    agir(
      'mandar',
      async () => {
        const { recibo } = await apiContaDoDia.mandarDeNovo(id);
        setEnvio(recibo);
        if (reciboNaoSaiu(recibo)) toast.info('O recibo não saiu pelo WhatsApp da loja.');
        else toast.success('Recibo mandado de novo.');
        mudou();
      },
      'Não deu para mandar o recibo. Tente de novo.',
    );
  const baixarRecibo = (conta: ContaVista) =>
    agir(
      'baixar',
      async () => {
        const a = await apiContaDoDia.recibo(id);
        baixarAnexo(a.blob, a.nome ?? nomeDoRecibo(conta.turno.dia));
      },
      'Não deu para baixar o recibo. Tente de novo.',
    );
  const baixarComprovante = (conta: ComPagamento) =>
    agir(
      'comprovante',
      async () => {
        const a = await apiContaDoDia.comprovante(id);
        baixarAnexo(a.blob, a.nome ?? `${nomeDoRecibo(conta.turno.dia).replace('recibo', 'comprovante').replace(/\.pdf$/, '')}.${EXTENSAO[conta.pagamento.comprovante.mime] ?? 'pdf'}`);
      },
      'Não deu para baixar o comprovante. Tente de novo.',
    );

  const duvida = c ? duvidaEmAberto(c) : null;
  const paraResponder = c?.duvidas.find((d) => d.id === respondendo) ?? null;
  const parado = defasada || !!ocupado;
  const lancando = c && form && c.situacao === 'conferida' && c.formulario ? (c as ComFormulario) : null;
  const paga = c && (c.situacao === 'paga' || c.situacao === 'recibo_confirmado') && c.pagamento ? (c as ComPagamento) : null;

  /** O que cada botão do servidor faz aqui, e o que ele diz enquanto faz. */
  const acoes: Record<Exclude<BotaoDaConta, 'abrir_ponto'>, { fazer: (conta: ContaVista) => void; qual?: Ocupado; fazendo?: string; principal?: boolean }> = {
    conferir: { fazer: (conta) => void conferir(conta), qual: 'conferir', fazendo: 'Conferindo…', principal: true },
    lancar: { fazer: (conta) => setForm({ pagoEm: agoraNaLoja(new Date(), conta.fuso), arquivo: null, erro: null }), principal: true },
    reenviar: { fazer: () => void mandarDeNovo(), qual: 'mandar', fazendo: 'Mandando…' },
    baixar: { fazer: (conta) => void baixarRecibo(conta), qual: 'baixar', fazendo: 'Baixando…' },
    corrigir: { fazer: () => setCorrigindo(true) },
  };
  const botoes = !c ? null : lancando && form ? (
    <>
      <Button type="button" variant="outline" disabled={!!ocupado} onClick={() => setForm(null)}>
        Voltar
      </Button>
      <Button type="button" disabled={parado || lancando.formulario.chavePix === null} onClick={() => void lerPrevia(form)}>
        {ocupado === 'previa' ? 'Conferindo o INSS…' : 'Lançar o pagamento'}
      </Button>
    </>
  ) : (
    c.rodape.botoes.map((b) => {
      if (b.id === 'abrir_ponto')
        return (
          <Link key={b.id} href="/pessoas" className={buttonVariants()}>
            {b.rotulo}
          </Link>
        );
      const a = acoes[b.id];
      return a ? (
        <Button key={b.id} type="button" variant={a.principal ? 'default' : 'outline'} disabled={parado} onClick={() => a.fazer(c)}>
          {a.qual && ocupado === a.qual ? a.fazendo : b.rotulo}
        </Button>
      ) : null;
    })
  );

  return (
    <Gaveta
      titulo={c ? `${c.pessoa.nome} · ${c.turno.dia}` : 'Conta do dia'}
      aoFechar={aoFechar}
      voltarPara="contas-titulo"
      larga
      rodape={
        c ? (
          <>
            <p className={`m-0 mr-auto min-w-0 flex-1 basis-48 self-center break-words text-sm ${texto2}`}>
              {lancando ? 'O recibo sai quando o pagamento for lançado.' : c.rodape.dica}
            </p>
            {botoes}
          </>
        ) : undefined
      }
    >
      <div className="space-y-5 text-sm">
        {leitura.tipo === 'carregando' && !c && <SkeletonList rows={6} />}
        {leitura.tipo === 'aviso' && (
          <Faixa tom="aviso" titulo="Esta conta não abre aqui">
            {leitura.texto}
          </Faixa>
        )}
        {temAviso && (
          <div ref={avisos} className="space-y-3">
            {leitura.tipo === 'erro' && (
              <>
                <Faixa tom="critico" titulo={c ? 'Não deu para reler a conta: o que está na tela pode ter mudado.' : 'Não deu para ler a conta.'} alerta>
                  {leitura.motivo && <span className={`block ${texto2}`}>{leitura.motivo}</span>}
                </Faixa>
                <Button type="button" variant="outline" size="sm" onClick={carregar}>
                  Tentar de novo
                </Button>
              </>
            )}
            {recado && <Faixa tom="aviso" titulo={recado} alerta />}
          </div>
        )}

        {c && (
          <>
            <div className="flex flex-wrap gap-1.5">
              <Selo tom={tomDaConta(c.situacao, !!duvida)} quebrar>
                {c.rotulo}
              </Selo>
            </div>
            {c.mudouDepoisDePaga && <Faixa tom="aviso" titulo={c.mudouDepoisDePaga} />}
            <TurnoEMarcacoes c={c} />
            {c.multa && (
              <Faixa tom="info" titulo="A multa do turno desmarcado">
                {c.multa.texto}
              </Faixa>
            )}
            {c.falta && <FaltaDaMarcacao falta={c.falta} />}
            <Parcelas c={c} />
            {c.inss && <InssDoMes inss={c.inss} />}
            {c.vale && <ValeDaConta vale={c.vale} />}
            {c.custo && <CustoDaConta custo={c.custo} />}

            {c.situacao === 'para_conferir' && (
              <Secao id="conta-conferir" titulo="Conferir">
                <p className="m-0 break-words">
                  Confira as marcações e as parcelas. Marcação errada se corrige {c.fonte === 'secullum' ? 'na Secullum' : 'em Pessoas › Gerenciamento de ponto'}, e a
                  conta se refaz. Conferir não paga: libera o lançamento do pagamento.
                </p>
              </Secao>
            )}
            {c.situacao === 'conferida' && c.conferida && !lancando && (
              <Faixa tom="ok" titulo={c.conferida.titulo}>
                {c.conferida.texto}
              </Faixa>
            )}
            {lancando && form && (
              <FormularioDoPagamento
                c={lancando}
                pagoEm={form.pagoEm}
                arquivo={form.arquivo}
                erro={form.erro}
                desligado={!!ocupado}
                aoMudarQuando={(pagoEm) => setForm((f) => f && { ...f, pagoEm, erro: null })}
                aoEscolherArquivo={(arquivo) => setForm((f) => f && { ...f, arquivo, erro: null })}
              />
            )}

            {paga && (
              <div className="space-y-2">
                <Faixa tom="ok" titulo={paga.pagamento.titulo}>
                  {paga.pagamento.texto}
                </Faixa>
                {envio && reciboNaoSaiu(envio) && <MandarPeloWhatsapp motivo={envio.motivo} waMe={envio.waMe} />}
                {c.confirmacao && (
                  <Faixa tom="ok" titulo={c.confirmacao.titulo}>
                    {c.confirmacao.texto}
                  </Faixa>
                )}
                <Button type="button" variant="outline" size="sm" disabled={!!ocupado} onClick={() => void baixarComprovante(paga)}>
                  {ocupado === 'comprovante' ? 'Baixando…' : 'Baixar o comprovante'}
                </Button>
              </div>
            )}
            {c.duvidas.map((d) => (
              <div key={d.id} className="space-y-2">
                <Faixa tom={d === duvida ? 'aviso' : 'info'} titulo={`${c.pessoa.sexo === 'F' ? 'A ' : c.pessoa.sexo === 'M' ? 'O ' : ''}${c.pessoa.primeiroNome} ${d === duvida ? 'tem' : 'teve'} uma dúvida`}>
                  &quot;{d.texto}&quot; · {d.em}, pelo link.
                  {d.resposta && (
                    <span className="mt-1 block">
                      Resposta{d.resposta.por ? ` de ${d.resposta.por}` : ''}, {d.resposta.em}: {d.resposta.texto}
                    </span>
                  )}
                </Faixa>
                {d === duvida && (
                  <Button type="button" size="sm" disabled={parado} onClick={() => setRespondendo(d.id)}>
                    Responder no WhatsApp
                  </Button>
                )}
              </div>
            ))}

            <Secao id="conta-recibo" titulo="O recibo">
              {c.recibo ? (
                <ReciboDaConta linhas={c.recibo.linhas} />
              ) : (
                <p className={`m-0 break-words ${texto2}`}>
                  <b className="block text-foreground">Sem recibo por enquanto</b>
                  O recibo sai depois {c.situacao === 'marcacao_faltando' ? 'da marcação que falta' : 'das marcações do ponto'}, da conferência e do pagamento.
                </p>
              )}
            </Secao>
            <HistoricoDaConta c={c} />
          </>
        )}
      </div>

      {lancando && form?.arquivo && previa && (
        <DialogoLancar
          c={lancando}
          pagoEm={form.pagoEm}
          arquivo={form.arquivo}
          previa={previa}
          aoFechar={() => setPrevia(null)}
          aoLancado={(r) => {
            setPrevia(null);
            setForm(null);
            reciboMandado(r.recibo, 'Pagamento lançado.');
          }}
          aoRecusado={recusar}
        />
      )}
      {paga && corrigindo && (
        <DialogoCorrigir
          c={paga}
          aoFechar={() => setCorrigindo(false)}
          aoCorrigido={(r) => {
            setCorrigindo(false);
            reciboMandado(r.recibo, 'Lançamento corrigido.');
          }}
          aoRecusado={recusar}
        />
      )}
      {c && paraResponder && (
        <DialogoResponderDuvida c={c} duvida={paraResponder} aoFechar={() => setRespondendo(null)} aoRespondida={mudou} aoRecusado={recusar} />
      )}
    </Gaveta>
  );
}
