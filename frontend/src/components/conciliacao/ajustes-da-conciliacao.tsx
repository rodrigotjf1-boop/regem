'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { handleApiError } from '@/lib/api';
import { apiConciliacao } from '@/lib/api-conciliacao';
import {
  ajustesNaTela,
  corpoDosAjustes,
  diaBr,
  emLista,
  enderecoMudou,
  OPCOES_DOS_AJUSTES,
  quantos,
  SEM_FILTRO,
  type AjustesLidos,
  type LeituraDa99,
  type MesDaConciliacao,
} from '@/lib/conciliacao';
import { toast } from '@/lib/toast';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin, type PinAberto } from '@/components/financeiro/contas/pin';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura, type Leitura } from '@/components/relatorios/leitura';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { quandoFoi } from './avisos-do-mes';
import { Quadro, useEnvio } from './quadro';

// BANCO E REPASSES › AJUSTES (protótipo `mockups/regem-conciliacao.html`, aba "Ajustes"; CN-4, CN-5, CN-6, CN-12 e CN-15), só do
// presidente. No modelo de Configurações, com a barra do que ainda não foi salvo. Só o que mudou vai ao servidor (V16). O que protege o
// dinheiro não muda aqui, e aparece com o cadeado.
//
// O RESUMO À CONTABILIDADE vai só ao endereço que o presidente confirmou com o PIN. O cadastro dela também é mexido pela gerência: quando
// o e-mail de lá muda, o resumo continua indo ao de antes, e a tela diz isso e oferece confirmar o novo.

const ID = 'conciliacao-ajustes';
const RESUMO = 'resumoContadora';

export function AjustesDaConciliacao({ aoMudarPendentes }: {
  /** Quantas alterações ainda não foram salvas: a faixa das partes não deixa sair com elas. */
  aoMudarPendentes: (n: number) => void;
}) {
  const leitura = useLeitura<AjustesLidos>(() => apiConciliacao.ajustes(), 'ajustes');
  // De onde vem cada lado: o que a própria conciliação leu, e até quando.
  const fontes = useLeitura<MesDaConciliacao>(() => apiConciliacao.mes(SEM_FILTRO), 'fontes');
  const [lidosDepois, setLidosDepois] = useState<AjustesLidos | null>(null);
  return (
    <Parte leitura={leitura} oQue="os ajustes da conciliação">
      {(lidos) => <Formulario dados={lidosDepois ?? lidos} fontes={fontes} aoLer={setLidosDepois} aoMudarPendentes={aoMudarPendentes} />}
    </Parte>
  );
}

/** O que esta tela só mostra: a frase no lugar do controle. Com o cadeado, é o que protege o dinheiro. */
const soParaLer = (id: string, rotulo: string, texto: string, ajuda?: string, cadeado = false): Ajuste => ({
  id,
  rotulo,
  ajuda,
  palavras: texto,
  tipo: 'livre',
  desenhar: () => (
    <span className="block break-words text-sm font-semibold">
      {cadeado && <span aria-hidden="true">🔒 </span>}
      {texto}
    </span>
  ),
});
const comCadeado = (id: string, rotulo: string, texto: string, ajuda?: string) => soParaLer(id, rotulo, texto, ajuda, true);

/** Os repasses da 99 já são lidos sozinhos, e a tela diz quando foi a última vez. */
const comoEstaA99 = (x: LeituraDa99, hoje: string): string => {
  if (!x) return 'A 99 não está ligada';
  if (!x.lidoEm) return x.comErro ? 'Ainda não lida: a última tentativa falhou' : 'Ainda não lida';
  return x.comErro ? `Lida ${quandoFoi(x.lidoEm, hoje)}; a última tentativa falhou` : `Lendo · ${quandoFoi(x.lidoEm, hoje)}`;
};

function osQueJaVieram({ leitura, lojas, hoje }: MesDaConciliacao): Ajuste[] {
  const ate = (canal: 'ifood' | 'maq', unidadeId: string) => leitura.informados.find((i) => i.canal === canal && i.unidadeId === unidadeId)?.ate ?? null;
  const doIfood = leitura.informados.filter((i) => i.canal === 'ifood' && i.ate);
  return [
    soParaLer('fonte-99', 'Repasses da 99', comoEstaA99(leitura['99'], hoje), 'Pela API financeira da 99, a cada 6 horas.'),
    soParaLer(
      'fonte-ifood',
      'Repasses do iFood',
      doIfood.length ? emLista(doIfood.map((i) => `${i.loja}: até ${diaBr(i.ate!, hoje)}`)) : 'Espera a homologação',
      'Pela porta financeira, depois da homologação. Até lá, o Regem vê a venda e o que caiu, mas não o desconto.',
    ),
    ...lojas.map((x, i) => {
      const dia = ate('maq', x.id);
      return soParaLer(
        `fonte-maq-${x.id}`,
        `Relatório da maquininha · ${x.nome}`,
        dia ? `Último: ${diaBr(dia, hoje)}` : 'Nunca importado',
        i === 0 ? 'O arquivo de recebimentos do site da maquininha. O Regem ainda não lê esse arquivo: até lá, os dias dela ficam em "Falta o dado", e a conferência é no site dela.' : undefined,
      );
    }),
  ];
}

function Formulario({ dados, fontes, aoLer, aoMudarPendentes }: {
  dados: AjustesLidos;
  fontes: Leitura<MesDaConciliacao>;
  aoLer: (d: AjustesLidos) => void;
  aoMudarPendentes: (n: number) => void;
}) {
  const salvos: Valores = ajustesNaTela(dados.ajustes);
  const [valores, setValores] = useState<Valores>(salvos);
  const [dialogo, setDialogo] = useState<'salvar' | 'endereco' | null>(null);
  const { contador } = dados;
  const { resumoVaiPara } = contador;
  const ligado = dados.ajustes.resumoContadora;
  const mudouDeEndereco = enderecoMudou(dados) && valores[RESUMO] === true;

  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'O que conta como bateu',
      itens: [
        comCadeado('casar', 'Casar sozinho', 'Só valor exato', 'Só com o valor exato, de 2 dias antes a 5 dias depois do previsto, um par de cada lado.'),
        {
          id: 'diasDeEspera',
          rotulo: 'Dias de espera depois do previsto',
          ajuda: 'Passou disso sem cair, vira "Não caiu" e o Mister avisa.',
          tipo: 'selecao',
          opcoes: OPCOES_DOS_AJUSTES.diasDeEspera,
        },
        {
          id: 'avisoMinimoCentavos',
          rotulo: 'Diferença que vale aviso',
          ajuda: 'Abaixo disso, a diferença fica na lista e não vai ao Mister. Não é aceita sozinha.',
          tipo: 'selecao',
          opcoes: OPCOES_DOS_AJUSTES.avisoMinimoCentavos,
        },
        comCadeado('aceitar', 'Aceitar uma diferença', 'Com você e o PIN', 'Sempre uma pessoa, com o motivo e o PIN de aprovação; nunca sozinho.'),
      ],
    },
    {
      titulo: 'De onde vem cada lado',
      itens: [
        ...(fontes.dados ? osQueJaVieram(fontes.dados) : []),
        {
          id: 'lembrarExtrato',
          rotulo: 'Lembrar de importar o extrato',
          ajuda: 'O extrato em OFX, conta por conta. Sem ele, nada vira "Não caiu".',
          tipo: 'selecao',
          opcoes: OPCOES_DOS_AJUSTES.lembrarExtrato,
        },
        comCadeado('golpe', 'Pix devolvido por golpe', 'Sempre separado', 'Quem marca é você, na aba Conciliação, em "Marcar um Pix devolvido".'),
      ],
      depois: fontes.erro ? (
        <p className="flex flex-wrap items-center gap-3 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-52 break-words">Não consegui ler de onde veio cada lado agora. {fontes.erro}</span>
          <Button type="button" variant="outline" size="sm" onClick={fontes.recarregar} disabled={fontes.carregando}>
            {fontes.carregando ? 'Tentando…' : 'Tentar de novo'}
          </Button>
        </p>
      ) : !fontes.dados ? (
        <p className={`text-sm ${texto2}`} role="status">
          Lendo de onde veio cada lado…
        </p>
      ) : undefined,
    },
    {
      titulo: 'Avisos pelo Mister',
      itens: [
        { id: 'avisarNaoCaiu', rotulo: 'Repasse que não caiu', ajuda: 'Depois dos dias de espera, com o texto pronto para o canal.', tipo: 'chave' },
        { id: 'avisarTaxa', rotulo: 'Taxa acima do combinado', ajuda: 'Quando o que foi cobrado passa do combinado.', tipo: 'chave' },
        { id: 'avisarGolpe', rotulo: 'Pix devolvido por golpe', ajuda: 'No dia, com o prazo para contestar.', tipo: 'chave' },
        { id: 'avisarMesBateu', rotulo: 'O mês que bateu, para fechar', ajuda: 'Quando o extrato cobre o mês inteiro e nada pede você.', tipo: 'chave' },
        comCadeado('retido', 'Repasse retido', 'Sempre avisa', 'Sempre no dia, com o "você reconhece?".'),
        {
          id: RESUMO,
          rotulo: 'Mandar o resumo do mês fechado à contabilidade',
          ajuda: (
            <span className="break-words">
              {contador.nome ? `${contador.nome}: só` : 'Só'} os totais por canal e as diferenças, sem o extrato.{' '}
              {ligado && resumoVaiPara ? `Vai para ${resumoVaiPara}.` : 'Ligar pede o PIN ao salvar.'}
            </span>
          ),
          palavras: 'contabilidade contador contadora e-mail resumo do mês fechado',
          tipo: 'chave',
          travado: !ligado && !contador.email ? 'O cadastro da contabilidade ainda não tem e-mail.' : undefined,
        },
      ],
      depois: !contador.email ? (
        <Faixa tom={ligado ? 'aviso' : 'info'} titulo={ligado ? 'O cadastro da contabilidade ficou sem e-mail' : 'Falta o e-mail da contabilidade'}>
          <p>
            {ligado && resumoVaiPara ? `O resumo continua indo para ${resumoVaiPara}, o endereço que você confirmou. ` : ''}O cadastro fica em {contador.onde.texto}.
          </p>
          <Link href={contador.onde.rota} className={buttonVariants({ variant: 'outline', className: 'mt-2 h-auto min-h-11 whitespace-normal' })}>
            Abrir o cadastro
          </Link>
        </Faixa>
      ) : mudouDeEndereco ? (
        <Faixa tom="aviso" titulo="O e-mail da contabilidade mudou no cadastro">
          <p>
            O resumo continua indo para {resumoVaiPara}, o endereço que você confirmou. No cadastro agora está {contador.email}. Para mandar ao novo, confirme com o seu PIN.
          </p>
          <Button type="button" variant="outline" className="mt-2 h-auto min-h-11 whitespace-normal" onClick={() => setDialogo('endereco')}>
            Confirmar o endereço novo
          </Button>
        </Faixa>
      ) : undefined,
    },
    {
      titulo: 'Fechar o mês',
      itens: [
        {
          id: 'lembrarFecharDia',
          rotulo: 'Lembrar de fechar o mês',
          ajuda: 'Só lembra quando o extrato já cobre o mês inteiro.',
          tipo: 'selecao',
          opcoes: OPCOES_DOS_AJUSTES.lembrarFecharDia,
        },
        comCadeado('fechar', 'Quem fecha', 'O presidente, com o PIN', 'Fechado, nada do mês muda.'),
        comCadeado('reabrir', 'Reabrir um mês fechado', 'Com o motivo e o PIN'),
      ],
    },
    {
      titulo: 'Open Finance',
      itens: [
        comCadeado(
          'open-finance',
          'Ler o extrato sozinho pelo Open Finance',
          'Desligado',
          'Desde R$ 2.500 por mês por um agregador, com auditoria todo ano. Fica desligado; o extrato em OFX não custa nada.',
        ),
      ],
    },
  ];

  const mudaram = alterados(grupos, valores, salvos);
  const pendentes = mudaram.length;
  useEffect(() => {
    aoMudarPendentes(pendentes);
    return () => aoMudarPendentes(0);
  }, [pendentes, aoMudarPendentes]);

  /** O que o servidor tem agora, com o que a pessoa mexeu e ainda não salvou por cima. */
  const receber = (novos: AjustesLidos) => {
    const la: Valores = ajustesNaTela(novos.ajustes);
    const semEmail = !novos.contador.email && !novos.ajustes.resumoContadora;
    setValores((v) => ({ ...la, ...Object.fromEntries(Object.keys(la).filter((k) => v[k] !== salvos[k] && !(k === RESUMO && semEmail)).map((k) => [k, v[k]])) }));
    aoLer(novos);
  };
  const lerDeNovo = async () => {
    setDialogo(null);
    try {
      receber(await apiConciliacao.ajustes());
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui ler os ajustes de novo. Atualize a página.'));
    }
  };

  const itens = grupos.flatMap((g) => g.itens);
  const comoSeLe = (it: Ajuste, v: Valor | undefined) => (it.tipo === 'chave' ? (v ? 'ligado' : 'desligado') : (it.opcoes?.find((o) => o.v === String(v))?.rotulo ?? String(v ?? '')));
  const trocas = itens.filter((it) => mudaram.includes(it.id)).map((it) => ({ rotulo: it.rotulo, de: comoSeLe(it, salvos[it.id]), para: comoSeLe(it, valores[it.id]) }));
  const doDialogo = {
    aoFechar: () => setDialogo(null),
    aoFeito: (novos: AjustesLidos) => {
      setDialogo(null);
      receber(novos);
    },
    aoReler: () => void lerDeNovo(),
  };

  return (
    <>
      <Ajustes
        id={ID}
        titulo="Ajustes"
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
        aoSalvar={() => setDialogo('salvar')}
        aoDescartar={() => {
          setValores(salvos);
          document.getElementById(`${ID}-titulo`)?.focus();
        }}
      />
      {dialogo === 'salvar' && (
        <Salvar
          {...doDialogo}
          titulo={`Salvar ${quantos(pendentes, 'alteração', 'alterações')}?`}
          trocas={trocas}
          valores={valores}
          mudaram={mudaram}
          confirmar={mudaram.includes(RESUMO) && valores[RESUMO] === true ? contador.email : null}
        />
      )}
      {dialogo === 'endereco' && (
        <Salvar
          {...doDialogo}
          titulo="Mandar o resumo para o endereço novo?"
          trocas={[
            { rotulo: 'Hoje vai para', para: resumoVaiPara ?? 'ninguém' },
            { rotulo: 'Passa a ir para', para: contador.email ?? '' },
          ]}
          valores={valores}
          mudaram={[]}
          confirmar={contador.email}
        />
      )}
    </>
  );
}

interface DoSalvar {
  titulo: string;
  /** Sem `de`, a linha diz só o valor: dois endereços compridos não cabem lado a lado. */
  trocas: { rotulo: string; de?: string; para: string }[];
  valores: Valores;
  /** Os ajustes que esta gravação leva. */
  mudaram: string[];
  /** O endereço que passa a receber o resumo: é o que pede o PIN. */
  confirmar: string | null;
  aoFechar: () => void;
  aoFeito: (novos: AjustesLidos) => void;
  aoReler: () => void;
}

const Salvar = (props: DoSalvar) => (props.confirmar ? <SalvarComOPin {...props} /> : <Dialogo {...props} />);
function SalvarComOPin(props: DoSalvar) {
  const p = usePin(apiConciliacao.pin);
  return <Dialogo {...props} p={p} />;
}

function Dialogo({ titulo, trocas, valores, mudaram, confirmar, aoFechar, aoFeito, aoReler, p }: DoSalvar & { p?: PinAberto }) {
  // Sem resposta: gravou quando tudo o que foi mandado já está lá.
  const jaEstaLa = async () => {
    const la = await apiConciliacao.ajustes();
    const naTela: Valores = ajustesNaTela(la.ajustes);
    return mudaram.every((k) => naTela[k] === valores[k]) && (!confirmar || la.contador.resumoVaiPara === confirmar);
  };
  const envio = useEnvio<AjustesLidos & { feito: string }>({ p, mudou: jaEstaLa, aoFeito, aoReler });
  const pronto = !p || (p.completo && !p.travado);
  const enviar = () => {
    if (pronto) void envio.mandar(() => apiConciliacao.salvarAjustes(corpoDosAjustes(valores, mudaram, confirmar && p ? { resumoPara: confirmar, pin: p.pin } : null)));
  };
  return (
    <Quadro titulo={titulo} botao={p ? 'Salvar com o PIN' : 'Salvar'} pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar} voltarPara={`${ID}-titulo`}>
      <ul className="space-y-1.5">
        {trocas.map((t) => (
          <li key={t.rotulo} className="break-words border-l-2 border-border pl-3">
            <b>{t.rotulo}</b>: {t.de !== undefined && `${t.de} → `}
            {t.para}
          </li>
        ))}
      </ul>
      {confirmar && (
        <Faixa tom="info" titulo={mudaram.length ? 'A contabilidade passa a receber o resumo de cada mês fechado' : 'O endereço de antes deixa de receber'}>
          Por e-mail, em {confirmar}: os totais por canal e as diferenças. O extrato não sai do Regem.
        </Faixa>
      )}
      {p && <BlocoDoPin p={p} id="ajustes-pin" oQue="Mandar o resumo à contabilidade" aoConfirmar={enviar} />}
    </Quadro>
  );
}
