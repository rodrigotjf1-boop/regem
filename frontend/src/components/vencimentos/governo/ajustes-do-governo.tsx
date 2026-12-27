'use client';

import { useEffect, useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { ApiError, handleApiError } from '@/lib/api';
import { apiGoverno, type RespostaDosAjustes } from '@/lib/api-governo';
import { OPCOES_DO_MODO, PEDEM_O_PIN, ajustesNaTela, corpoDosAjustes, diaBr, nomesParaEscolher, opcoesEm, plural } from '@/lib/governo';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin, type PinAberto } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { VistaDosAjustes, fixo, type OutraVista } from '../vista-dos-ajustes';

// VENCIMENTOS › AJUSTES DAS CERTIDÕES (protótipo `mockups/regem-certidoes-e-caixas.html`, aba "Ajustes"), só do presidente: as certidões, a
// consulta oficial, as caixas, o Diário, o advogado e o Banco Central. Vai ao servidor só o que mudou (V16), depois da lista do que muda.
// Mudar por onde se fala com o advogado pede o PIN de aprovação: é para aquele número que vai a publicação da empresa.

const ID = 'gov-ajustes';
const FALTA_NO_CADASTRO = 'Falta no cadastro';
const ONDE_FICA_O_NOME = 'O nome vem do cadastro fiscal. Preencha em Financeiro › Configuração.';
/** O que ainda não existe aparece desligado, com o preço, e não dá para ligar. */
const NAO_ESTA_EM_USO = 'Ainda não está em uso.';

const chaveDesligada = (id: string, rotulo: string, ajuda: string): Ajuste => ({ id, rotulo, ajuda, tipo: 'chave', travado: NAO_ESTA_EM_USO });

function gruposDe(d: RespostaDosAjustes): GrupoDeAjustes[] {
  const { contador, valores: v, nomesDoCadastro } = d;
  const noContador = contador.nome ? `${contador.nome}, do contador` : 'O contador';
  const quemOlha = (id: string, rotulo: string): Ajuste => ({
    id,
    rotulo,
    tipo: 'selecao',
    opcoes: [
      { v: 'presidente', rotulo: 'Você' },
      { v: 'contador', rotulo: noContador },
    ],
  });
  const nome = (id: 'razaoSocial' | 'fantasia', rotulo: string): Ajuste =>
    nomesDoCadastro[id] || v[id]
      ? { id, rotulo, tipo: 'selecao', opcoes: nomesParaEscolher(nomesDoCadastro[id], v[id]) }
      : fixo(id, rotulo, FALTA_NO_CADASTRO, ONDE_FICA_O_NOME);
  const semNome = !v.razaoSocial && !v.fantasia && !v.outroNome;

  return [
    {
      titulo: 'As certidões',
      itens: [
        {
          id: 'folgaLonga',
          rotulo: 'Folga das certidões de 180 dias',
          ajuda: 'O último dia seguro é o vencimento menos a folga: o tempo de tirar de novo e de resolver uma pendência.',
          tipo: 'selecao',
          opcoes: opcoesEm([15, 30, 45], (n) => `${n} dias`),
        },
        {
          id: 'folgaCurta',
          rotulo: 'Folga das certidões de 30 dias',
          ajuda: 'A do FGTS se renova a partir do 5º dia antes de vencer.',
          tipo: 'selecao',
          opcoes: opcoesEm([3, 5, 7], (n) => `${n} dias`),
        },
        fixo('federalETrabalhista', 'Federal e trabalhista', 'Sempre em dia', 'Valem 180 dias: um aviso por semestre.'),
        { id: 'modoFgts', rotulo: 'Certidão do FGTS', ajuda: 'Vale 30 dias. "Sempre em dia" é um aviso por mês.', tipo: 'selecao', opcoes: OPCOES_DO_MODO },
        {
          id: 'modoEstado',
          rotulo: 'Certidões do estado',
          ajuda: 'A validade muda em cada estado; o Regem usa a que está escrita na certidão.',
          tipo: 'selecao',
          opcoes: OPCOES_DO_MODO,
        },
        { id: 'modoCidade', rotulo: 'Certidões da cidade', tipo: 'selecao', opcoes: OPCOES_DO_MODO },
        fixo(
          'quemDepende',
          'Quem depende de uma certidão',
          'Por certidão',
          'Marcada em "Quem depende das certidões" (o banco, um contrato), ela fica sempre em dia até a data, e o Mister avisa mais cedo.',
        ),
      ],
    },
    {
      titulo: 'A consulta oficial (Serpro)',
      nota: 'Ainda não está em uso: o Regem não consulta o governo por aqui, e nada é cobrado. Os preços são os da tabela do Serpro.',
      itens: [
        fixo('procuracao', 'A procuração eletrônica', 'Ainda não dada', 'Da empresa ao CNPJ da DMS, no e-CAC. Sem ela, o Regem não chama o Serpro, e nada é cobrado.'),
        chaveDesligada('serproAviso', 'Saber no dia que chegou mensagem na Receita', 'Grátis, com a procuração. Não diz o assunto e nunca abre a mensagem.'),
        chaveDesligada('serproSituacao', 'O relatório da situação fiscal', 'R$ 0,32 por relatório, só quando o aviso grátis acusar mudança.'),
        chaveDesligada(
          'serproFederal',
          'Tirar a certidão federal pelo Serpro',
          'R$ 0,8788 por consulta, uma vez, no último dia seguro. "Em processamento" também cobra: uma certidão nova pode gastar duas. Não pede a procuração.',
        ),
        fixo('serproTeto', 'Teto por mês', 'Você escolhe quando entrar em uso', 'Bateu no teto, a parte paga para, e fica só o aviso grátis.'),
      ],
    },
    {
      titulo: 'As caixas do governo',
      itens: [
        quemOlha('quemReceita', 'Quem olha a caixa postal da Receita'),
        quemOlha('quemSimples', 'Quem olha a caixa do Simples'),
        {
          id: 'quemJustica',
          rotulo: 'Quem olha a caixa da Justiça',
          tipo: 'selecao',
          opcoes: [
            { v: 'presidente', rotulo: 'Você' },
            { v: 'advogado', rotulo: 'O advogado' },
          ],
        },
        quemOlha('quemTrabalho', 'Quem olha a caixa do Ministério do Trabalho'),
        {
          id: 'domicilio',
          rotulo: 'A empresa tem cadastro no Domicílio Judicial',
          ajuda: 'Micro e pequena com e-mail na Redesim são dispensadas, e a Justiça usa esse e-mail. Na dúvida, cadastrar.',
          tipo: 'selecao',
          opcoes: [
            { v: 'tem', rotulo: 'Tem' },
            { v: 'nao_tem', rotulo: 'Não tem: usa o e-mail da Redesim' },
            { v: 'nao_sei', rotulo: 'Não sei' },
          ],
        },
        {
          id: 'respostaDoContador',
          rotulo: 'A resposta do contador conta como "Já olhei"',
          ajuda: '"Olhei, nada novo", dito por ele, marca a caixa com o nome dele.',
          tipo: 'chave',
        },
        fixo(
          'lembretes',
          'Os lembretes',
          'Pela caixa',
          'Justiça a cada 2 dias úteis; Trabalho toda segunda; Receita a cada 10 dias, sem a procuração; Simples todo mês. Com os avisos do Mister em pausa, eles também param.',
        ),
      ],
      depois: contador.nome ? undefined : (
        <p className="flex flex-wrap items-center gap-3 text-sm">
          <span className="min-w-0 flex-1 basis-60">O contador ainda não está no cadastro. O contato dele fica em {contador.onde.texto}.</span>
          <a href={contador.onde.rota} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), BOTAO_DO_PE)}>
            Cadastrar o contador
          </a>
        </p>
      ),
    },
    {
      titulo: 'O Diário da Justiça',
      nota: semNome
        ? 'Escolha os nomes da empresa e salve: sem eles, a procura não começa.'
        : 'A procura usa só os nomes que você confirmou aqui.',
      itens: [
        { id: 'diarioLigado', rotulo: 'Procurar todo dia', ajuda: 'Grátis, pela via aberta do CNJ.', tipo: 'chave' },
        nome('razaoSocial', 'Razão social'),
        nome('fantasia', 'Nome fantasia'),
        { id: 'outroNome', rotulo: 'Outro nome', ajuda: 'Um nome antigo da empresa, por exemplo.', tipo: 'texto', opcional: true, placeholder: 'Em branco', maximo: 150 },
        fixo('buscaPaga', 'A busca paga', 'Depois', 'Escavador e Jusbrasil ficam para depois, com o preço ao lado.'),
      ],
    },
    {
      titulo: 'O advogado e o Banco Central',
      itens: [
        { id: 'escritorio', rotulo: 'Escritório do advogado', tipo: 'texto', opcional: true, placeholder: 'Em branco', maximo: 80 },
        {
          id: 'whatsapp',
          rotulo: 'Telefone do WhatsApp do advogado',
          ajuda: 'É para este número que vai a publicação da empresa. Mudar pede o PIN ao salvar.',
          tipo: 'texto',
          entrada: 'tel',
          opcional: true,
          placeholder: 'Com o DDD',
          maximo: 30,
        },
        { id: 'email', rotulo: 'E-mail do advogado', ajuda: 'Mudar pede o PIN ao salvar.', tipo: 'texto', entrada: 'email', opcional: true, placeholder: 'Em branco', maximo: 160 },
        {
          id: 'bcMeses',
          rotulo: 'Lembrar o relatório do Banco Central',
          ajuda: 'O Registrato: grátis; o Regem não entra.',
          palavras: 'registrato',
          tipo: 'selecao',
          opcoes: opcoesEm([3, 6], (n) => `A cada ${n} meses`),
        },
        {
          id: 'bcProtege',
          rotulo: 'BC Protege+',
          ajuda: `Só você liga, no Registrato. Aqui fica o que você disse${v.bcProtegeEm ? `: ligado em ${diaBr(v.bcProtegeEm)}` : ''}.`,
          tipo: 'chave',
        },
      ],
    },
  ];
}

export function AjustesDoGoverno({ voltar, aoVoltar, aoSalvar, outra }: { voltar: string; aoVoltar: () => void; aoSalvar: () => void; outra?: OutraVista }) {
  const { l, carregar } = useLeitura(apiGoverno.ajustes, 0, 'Não consegui abrir os ajustes agora.');
  return (
    <VistaDosAjustes voltar={voltar} aoVoltar={aoVoltar} outra={outra}>
      {(aoMudarPendentes) =>
        l.tipo === 'ok' ? (
          <Formulario lidos={l.v} aoSalvar={aoSalvar} aoMudarPendentes={aoMudarPendentes} />
        ) : l.tipo === 'erro' ? (
          <Falhou msg={l.msg} tentar={carregar} />
        ) : (
          <SkeletonList rows={4} />
        )
      }
    </VistaDosAjustes>
  );
}

/** Em que campo aparece cada recusa. A do nome curto diz qual. */
const CAMPO_DA_RECUSA: Record<string, string> = { WHATSAPP_INVALIDO: 'whatsapp', EMAIL_INVALIDO: 'email' };
type Recusa = { code?: string; details?: { campo?: string; agora?: RespostaDosAjustes; nomes?: RespostaDosAjustes['nomesDoCadastro'] } };

function Formulario({ lidos, aoSalvar, aoMudarPendentes }: { lidos: RespostaDosAjustes; aoSalvar: () => void; aoMudarPendentes: (n: number) => void }) {
  const [dados, setDados] = useState(lidos);
  const salvos: Valores = ajustesNaTela(dados);
  const [valores, setValores] = useState<Valores>(salvos);
  const [conferindo, setConferindo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [erros, setErros] = useState<Record<string, string | undefined>>({});
  const grupos = gruposDe(dados);
  const mudaram = alterados(grupos, valores, salvos);
  const pendentes = mudaram.length;
  useEffect(() => aoMudarPendentes(pendentes), [pendentes, aoMudarPendentes]);

  const aoTitulo = () => document.getElementById(`${ID}-titulo`)?.focus();
  const soOQueMudou = () => Object.fromEntries(mudaram.map((id) => [id, valores[id]]));

  /** Recusado: ou o campo está errado, ou alguém mudou os ajustes com esta tela aberta. O que a pessoa mexeu continua aqui. */
  const recusou = (e: unknown) => {
    const { code, details } = (e instanceof ApiError ? e : {}) as Recusa;
    const campo = code === 'NOME_CURTO' ? details?.campo : CAMPO_DA_RECUSA[code ?? ''];
    if (campo) return setErros({ [campo]: handleApiError(e) });
    if (code === 'MUDOU' && details?.agora) {
      setDados(details.agora);
      setValores({ ...ajustesNaTela(details.agora), ...soOQueMudou() });
      return setErro('os ajustes mudaram com esta tela aberta. As suas alterações continuam aqui: confira e salve de novo.');
    }
    if (code === 'NOME_MUDOU' && details?.nomes) {
      setDados({ ...dados, nomesDoCadastro: details.nomes });
      setValores({ ...valores, razaoSocial: salvos.razaoSocial, fantasia: salvos.fantasia });
    }
    setErro(handleApiError(e, 'não consegui falar com o Regem. Confira a internet e tente de novo.'));
  };

  const salvar = async (p?: PinAberto) => {
    if (salvando || !pendentes) return;
    const enviados = valores;
    setSalvando(true);
    setErro('');
    p?.setAviso('');
    try {
      const novos = await apiGoverno.salvarAjustes({ versao: dados.versao, ...corpoDosAjustes(valores, mudaram), ...(p && { pin: p.pin }) });
      setDados(novos);
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, ajustesNaTela(novos)));
      toast.success(p ? 'Salvo com o PIN.' : 'Salvo.');
      setConferindo(false);
      aoSalvar();
      setTimeout(aoTitulo, 0);
    } catch (e) {
      if (p?.tratarErro(e)) return;
      setConferindo(false);
      recusou(e);
    } finally {
      p?.setPin('');
      setSalvando(false);
    }
  };

  const itens = grupos.flatMap((g) => g.itens);
  const mudancas = mudaram.map((id) => {
    const it = itens.find((x) => x.id === id)!;
    return { id, rotulo: it.rotulo, de: porExtenso(it, salvos[id]), para: porExtenso(it, valores[id]) };
  });
  const Janela = mudaram.some((id) => PEDEM_O_PIN.includes(id)) ? ConferirComOPin : Conferir;

  return (
    <>
      <Ajustes
        id={ID}
        titulo="Ajustes das certidões e das caixas"
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, valor) => {
          setValores((v) => ({ ...v, [chave]: valor }));
          setErros((e) => (e[chave] ? { ...e, [chave]: undefined } : e));
        }}
        aoSalvar={() => setConferindo(true)}
        aoDescartar={() => {
          setValores(salvos);
          setErro('');
          setErros({});
          aoTitulo();
        }}
        salvando={salvando}
        erro={erro}
        erros={erros}
      />
      {conferindo && <Janela mudancas={mudancas} salvando={salvando} aoFechar={() => setConferindo(false)} aoSalvar={(p) => void salvar(p)} />}
    </>
  );
}

function porExtenso(it: Ajuste, v: Valor | undefined): string {
  if (typeof v === 'boolean') return v ? 'ligado' : 'desligado';
  return it.opcoes?.find((o) => o.v === v)?.rotulo ?? (String(v ?? '').trim() || 'em branco');
}

interface PropsDaConferencia {
  mudancas: readonly { id: string; rotulo: string; de: string; para: string }[];
  salvando: boolean;
  aoFechar: () => void;
  aoSalvar: (p?: PinAberto) => void;
}

/** A lista do que muda, antes de gravar. */
function Conferir({ mudancas, salvando, aoFechar, aoSalvar, p }: PropsDaConferencia & { p?: PinAberto }) {
  if (p?.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => p.setCriando(false)}
        aoSalvar={() => {
          p.setCriando(false);
          p.abrir();
        }}
      />
    );
  const pronto = !p || (p.completo && !p.travado);
  const enviar = () => pronto && !salvando && aoSalvar(p);
  return (
    <Dialogo
      titulo={`Salvar ${plural(mudancas.length, 'alteração', 'alterações')}?`}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={salvando} onClick={aoFechar}>
            Voltar
          </Button>
          {p?.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" data-foco-inicial={p ? undefined : true} disabled={!pronto || salvando} onClick={enviar}>
              {salvando ? 'Salvando…' : p ? 'Salvar com o PIN' : 'Salvar'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <ul className="space-y-2">
          {mudancas.map((m) => (
            <li key={m.id} className="break-words">
              <b className="block">{m.rotulo}</b>
              <span className={texto2}>
                {m.de} → <span className="text-foreground">{m.para}</span>
              </span>
            </li>
          ))}
        </ul>
        {p && <BlocoDoPin p={p} id="gov-ajustes-pin" oQue="Mudar o contato do advogado" aoConfirmar={enviar} />}
      </div>
    </Dialogo>
  );
}

const ConferirComOPin = (props: PropsDaConferencia) => <Conferir {...props} p={usePin(apiGoverno.pin)} />;
