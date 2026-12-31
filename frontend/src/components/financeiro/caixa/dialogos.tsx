'use client';

import { useId, useState } from 'react';
import { apiCaixa } from '@/lib/api-caixa-90-dias';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import {
  corpoDaProposta,
  corpoDaRetirada,
  emCentavos,
  errosDaProposta,
  LETRAS_DE_QUEM,
  LETRAS_DO_SOCIO,
  linkDoRecado,
  OUTRO_SOCIO,
  PROPOSTA_VAZIA,
  quemEscolhido,
  type Caixa90Dias,
  type FormularioDaProposta,
  type NoNomeDaEmpresa,
  type OpcaoDoCaixa,
  type OQueERetirada,
  type PropostaNaTela,
  type RetiradaDoSocio,
  type SociosDoCaixa,
} from '@/lib/caixa-90-dias';
import { emReais } from '@/lib/contas-a-pagar';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { copiar } from '@/components/dados-da-loja/pecas';
import { MandarRecado } from '@/components/vencimentos/contratos/mandar-recado';
import { usePortaDosContratos } from '@/components/vencimentos/contratos/porta';
import { Quadro } from '../agenda/dialogos';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Marca, Par, Pares } from '../contas/pecas';
import { useEnvio } from './envio';
import { Dica, Passos, Reais } from './pecas';

// AS AÇÕES DO CAIXA E DO CUSTO DO DINHEIRO, cada uma em diálogo (protótipo `mockups/regem-caixa-e-contratos.html`). Nenhuma paga, antecipa nem
// contrata: a pessoa diz o que sabe, e a previsão é refeita. O que se faz fora do Regem vem escrito, passo a passo. Só o recado do fornecedor sai
// daqui, e só com os contratos ligados (CX-13): pela porta deles, com "enviar 1" digitado. Sem eles, a pessoa copia e manda.

export type DialogoDoCaixa =
  | { qual: 'saldo' }
  | { qual: 'mudar' | 'cartao' | 'recado'; opcao: OpcaoDoCaixa }
  | { qual: 'desfazer'; combinada: Caixa90Dias['combinadas'][number] }
  | { qual: 'retirada'; r: RetiradaDoSocio; socios: SociosDoCaixa }
  | { qual: 'proposta' }
  | { qual: 'tirar'; p: PropostaNaTela }
  | { qual: 'papeis'; ano: number }
  | { qual: NoNomeDaEmpresa['qual'] };

interface Props {
  aoFechar: () => void;
  /** Gravou, ou já não é o que estava na tela: ela lê de novo. */
  aoMudar: () => void;
}

export function DialogosDoCaixa({ d, ...p }: Props & { d: DialogoDoCaixa }) {
  switch (d.qual) {
    case 'saldo':
      return <DizerSaldo {...p} />;
    case 'mudar':
      return <MudarData {...p} opcao={d.opcao} />;
    case 'desfazer':
      return <Desfazer {...p} combinada={d.combinada} />;
    case 'cartao':
      return (
        <SoLer titulo="Pedir só esta vez" aoFechar={p.aoFechar}>
          <Passos passos={d.opcao.passos} />
          <Dica>Quem antecipa é você. O Regem nunca faz isso.</Dica>
        </SoLer>
      );
    case 'recado':
      return <Recado opcao={d.opcao} aoFechar={p.aoFechar} />;
    case 'retirada':
      return <DizerRetirada {...p} r={d.r} socios={d.socios} />;
    case 'proposta':
      return <PorProposta {...p} />;
    case 'tirar':
      return <TirarProposta {...p} p={d.p} />;
    case 'papeis':
      return (
        <SoLer titulo="Os papéis do pedido" aoFechar={p.aoFechar}>
          <ul className="list-disc space-y-2 pl-5">
            <li>A receita de {d.ano}, da declaração que o contador entrega.</li>
            <li>As certidões em dia. O que estiver guardado fica em Vencimentos.</li>
            <li>A lista de empregados de hoje: é o número que precisa ser mantido.</li>
            <li>O contrato social e o documento dos sócios.</li>
          </ul>
          <Dica>Leve ao banco em que a empresa já tem conta. Quem pede é você.</Dica>
        </SoLer>
      );
    case 'registrato':
      return (
        <Lembrete
          {...p}
          qual="registrato"
          titulo="Como olhar o Registrato"
          botao="Já olhei"
          feito="Anotado. Olhe de novo daqui a 3 meses."
          passos={[
            { titulo: 'Entre no Registrato, no site do Banco Central', texto: 'Com a conta gov.br do dono, nível prata ou ouro' },
            { titulo: 'Escolha a empresa', texto: 'E baixe o relatório de empréstimos e o de contas' },
            { titulo: 'Confira um por um', texto: 'Empréstimo ou conta que você não reconhece: fale com o banco no mesmo dia' },
          ]}
        />
      );
    case 'protege':
      return (
        <Lembrete
          {...p}
          qual="protege"
          titulo="Como ligar o BC Protege+"
          botao="Já liguei"
          feito="Anotado."
          passos={[
            { titulo: 'Entre em Meu BC, no site do Banco Central', texto: 'Com a conta gov.br do dono' },
            { titulo: 'Ligue a proteção', texto: 'Para você e para a empresa' },
            { titulo: 'Para abrir uma conta de verdade, desligue antes', texto: 'E ligue de novo depois' },
          ]}
        />
      );
  }
}

/** O que é só para ler: o passo a passo de fora do Regem. */
function SoLer({ titulo, aoFechar, children }: { titulo: string; aoFechar: () => void; children: React.ReactNode }) {
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <Button type="button" onClick={aoFechar}>
          Entendi
        </Button>
      }
    >
      <div className="space-y-4 text-sm">{children}</div>
    </Dialogo>
  );
}

function Lembrete({ qual, titulo, passos, botao, feito, ...p }: Props & { qual: NoNomeDaEmpresa['qual']; titulo: string; passos: { titulo: string; texto: string }[]; botao: string; feito: string }) {
  const { envio, mandar } = useEnvio(p);
  return (
    <Quadro titulo={titulo} botao={botao} pronto envio={envio} aoFechar={p.aoFechar} aoEnviar={() => void mandar(() => apiCaixa.lembrete(qual), feito)}>
      <Passos passos={passos} />
    </Quadro>
  );
}

function DizerSaldo(p: Props) {
  const id = useId();
  const [valor, setValor] = useState('');
  const [negativo, setNegativo] = useState(false);
  const { envio, chave, mandar } = useEnvio(p);
  const centavos = emCentavos(valor);
  return (
    <Quadro
      titulo="Dizer o saldo de hoje"
      botao="Guardar"
      pronto={centavos !== null}
      envio={envio}
      aoFechar={p.aoFechar}
      aoEnviar={() => void mandar(() => apiCaixa.dizerSaldo({ id: chave, centavos: negativo && centavos ? -centavos : (centavos ?? 0) }), 'Guardado. O caixa foi refeito.')}
    >
      <div className="space-y-1">
        <Label htmlFor={`${id}-valor`}>Quanto tem na conta da empresa agora</Label>
        <InputMoeda id={`${id}-valor`} value={valor} onChange={setValor} className="max-w-64" descritoPor={`${id}-dica`} />
        <p id={`${id}-dica`} className={`text-xs ${texto2}`}>
          Com mais de uma conta, some todas. Serve até o próximo extrato: o do banco sempre vale mais.
        </p>
      </div>
      <Marca id={`${id}-negativo`} marcada={negativo} aoMudar={setNegativo}>
        A conta está no vermelho
      </Marca>
    </Quadro>
  );
}

/** Só a previsão deste caixa muda: a conta lançada continua com a data dela, e o fornecedor precisa ter dito que sim. */
function MudarData({ opcao, ...p }: Props & { opcao: OpcaoDoCaixa }) {
  const { envio, chave, mandar } = useEnvio(p);
  const m = opcao.mudanca;
  if (!m) return null;
  const daRetirada = opcao.chave === 'retirada';
  return (
    <Quadro
      titulo={daRetirada ? 'Mudar a data da retirada' : `Mudar a data: ${m.nome}`}
      botao="Mudar"
      pronto
      envio={envio}
      aoFechar={p.aoFechar}
      aoEnviar={() => void mandar(() => apiCaixa.mudarData({ id: chave, opcao: opcao.chave, chave: m.chave, para: m.para, centavos: m.centavos }), 'Mudada. O caixa já foi refeito.')}
    >
      <Pares>
        {[m.ficaNoDia, m.vaiPara].map(
          (x) =>
            x && (
              <Par key={x.quando} rotulo={x.quando}>
                <Reais centavos={x.centavos} />
              </Par>
            ),
        )}
      </Pares>
      <p>
        Muda só a previsão deste caixa. Em Contas a pagar, a conta continua na data dela.{' '}
        {daRetirada ? 'Combine com os outros sócios.' : 'Mude depois que o fornecedor disser que sim.'}
      </p>
    </Quadro>
  );
}

function Desfazer({ combinada, ...p }: Props & { combinada: Caixa90Dias['combinadas'][number] }) {
  const { envio, mandar } = useEnvio(p);
  return (
    <Quadro
      titulo="Voltar para a data de antes?"
      resumo={combinada.nome}
      botao="Voltar a data"
      pronto
      envio={envio}
      aoFechar={p.aoFechar}
      aoEnviar={() => void mandar(() => apiCaixa.desfazerData(combinada.id), 'Desfeita. O caixa já foi refeito.')}
    >
      <p>{combinada.texto}. Muda só a previsão deste caixa.</p>
    </Quadro>
  );
}

/** O recado da compra: quem diz se o Regem manda é o servidor, na hora em que a pessoa abre. */
function Recado(p: { opcao: OpcaoDoCaixa; aoFechar: () => void }) {
  const { porta } = usePortaDosContratos();
  const { chave } = p.opcao;
  if (chave !== 'compra-1' && chave !== 'compra-2') return <RecadoParaCopiar {...p} />;
  if (porta.tipo === 'lendo')
    return (
      <Dialogo titulo="Um instante…" aoFechar={p.aoFechar}>
        <p role="status" className="text-sm">
          Escrevendo o recado.
        </p>
      </Dialogo>
    );
  if (porta.tipo === 'ligada') return <MandarRecado chave="compra" buscar={() => apiContratos.recadoDaCompra(chave)} aoMudar={() => {}} aoFechar={p.aoFechar} />;
  return <RecadoParaCopiar {...p} />;
}

/** O texto pronto para o fornecedor. Nada sai daqui: a conversa abre com o texto escrito, e quem envia é a pessoa. */
function RecadoParaCopiar({ opcao, aoFechar }: { opcao: OpcaoDoCaixa; aoFechar: () => void }) {
  const id = useId();
  const [texto, setTexto] = useState(opcao.recado ?? '');
  const vazio = !texto.trim();
  return (
    <Dialogo
      titulo="Escrever ao fornecedor"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" variant={opcao.telefone ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={vazio} onClick={() => void copiar(texto, 'Copiado. Cole na conversa com o fornecedor.')}>
            Copiar
          </Button>
          {opcao.telefone && !vazio && (
            <a href={linkDoRecado(opcao.telefone, texto)} target="_blank" rel="noopener noreferrer" className={buttonVariants({ className: BOTAO_DO_PE })}>
              Abrir no WhatsApp
            </a>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words font-semibold">{opcao.mudanca?.nome}</p>
        <div className="space-y-1">
          <Label htmlFor={`${id}-texto`}>Pode mudar antes de mandar</Label>
          <textarea id={`${id}-texto`} rows={6} maxLength={1000} value={texto} onChange={(e) => setTexto(e.target.value)} className={AREA_DE_TEXTO} />
        </div>
        <Dica>
          {opcao.telefone ? 'Quem manda é você, do seu WhatsApp.' : 'Este fornecedor está sem telefone em Cadastros › Fornecedores: copie o texto e mande você.'} Quando ele disser que sim, volte e
          mude a data aqui.
        </Dica>
      </div>
    </Dialogo>
  );
}

/** Uma escolha entre poucas, com a explicação de cada uma à vista. */
function Escolha<V extends string>({ legenda, nome, opcoes, valor, aoMudar }: {
  legenda: string;
  nome: string;
  opcoes: readonly { valor: V; nome: string; explica?: string }[];
  valor: V | '';
  aoMudar: (v: V) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 font-semibold">{legenda}</legend>
      {opcoes.map((o) => (
        <label key={o.valor} htmlFor={`${nome}-${o.valor}`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3">
          <input
            id={`${nome}-${o.valor}`}
            type="radio"
            name={nome}
            checked={valor === o.valor}
            onChange={() => aoMudar(o.valor)}
            className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
          />
          <span className="min-w-0 break-words">
            <span className="block font-semibold">{o.nome}</span>
            {o.explica && <span className={`block text-xs ${texto2}`}>{o.explica}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function DizerRetirada({ r, socios, ...p }: Props & { r: RetiradaDoSocio; socios: SociosDoCaixa }) {
  const id = useId();
  const [quem, setQuem] = useState(quemEscolhido(r, socios.pessoas));
  const [nome, setNome] = useState(r.quemId ? '' : (r.quem ?? ''));
  const [oQueE, setOQueE] = useState<OQueERetirada | ''>(r.oQueE ?? '');
  const { envio, mandar } = useEnvio(p);
  const pronto = !!oQueE && !!quem && (quem !== OUTRO_SOCIO || !!nome.trim());
  return (
    <Quadro
      titulo="O que é esta retirada?"
      botao="Anotar"
      pronto={pronto}
      envio={envio}
      aoFechar={p.aoFechar}
      aoEnviar={() => oQueE && void mandar(() => apiCaixa.dizerRetirada(r.id, corpoDaRetirada({ quem, nome, oQueE, versao: r.versao })), 'Anotada.')}
    >
      <Pares>
        <Par rotulo="Quando">{r.quando}</Par>
        <Par rotulo="Quanto">
          <Reais centavos={r.centavos} />
        </Par>
      </Pares>
      <Escolha
        legenda="De quem é"
        nome={`${id}-quem`}
        valor={quem}
        aoMudar={setQuem}
        opcoes={[...socios.pessoas.map((x) => ({ valor: x.id, nome: x.nome })), { valor: OUTRO_SOCIO, nome: 'Outro sócio', explica: 'Quem não entra no Regem' }]}
      />
      {quem === OUTRO_SOCIO && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-nome`}>Nome do sócio</Label>
          <Input id={`${id}-nome`} value={nome} maxLength={LETRAS_DO_SOCIO} autoComplete="off" onChange={(e) => setNome(e.target.value)} />
        </div>
      )}
      <Escolha legenda="O que é" nome={`${id}-oque`} valor={oQueE} aoMudar={setOQueE} opcoes={socios.opcoes} />
      <Dica>Fica anotada aqui, para você mostrar ao contador. Eu não digo quanto dá para tirar: isso é com ele.</Dica>
    </Quadro>
  );
}

function Campo({ id, rotulo, dica, erro, children }: { id: string; rotulo: string; dica?: string; erro?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
      {(erro || dica) && (
        <p id={`${id}-dica`} className={`break-words text-xs ${erro ? 'font-semibold text-destructive' : texto2}`}>
          {erro ?? dica}
        </p>
      )}
    </div>
  );
}

const DE_DINHEIRO = [
  ['seguro', 'Seguro'],
  ['tarifa', 'Tarifa'],
  ['imposto', 'Imposto'],
] as const;
function PorProposta(p: Props) {
  const id = useId();
  const [f, setF] = useState<FormularioDaProposta>(PROPOSTA_VAZIA);
  // O que falta só aparece depois de a pessoa tentar: o diálogo não abre cheio de vermelho.
  const [tentou, setTentou] = useState(false);
  const { envio, chave, mandar } = useEnvio(p);
  const erros = errosDaProposta(f);
  const mostra = tentou ? erros : {};
  const mudar = (campo: keyof FormularioDaProposta) => (v: string) => setF((antes) => ({ ...antes, [campo]: v }));
  const enviar = () => {
    setTentou(true);
    if (!Object.keys(erros).length) void mandar(() => apiCaixa.porProposta(corpoDaProposta(chave, f)), 'Posta na comparação.');
  };
  return (
    <Quadro titulo="Pôr uma proposta" botao="Comparar" pronto envio={envio} aoFechar={p.aoFechar} aoEnviar={enviar}>
      <Campo id={`${id}-de`} rotulo="De quem é" erro={mostra.deQuem}>
        <Input id={`${id}-de`} value={f.deQuem} maxLength={LETRAS_DE_QUEM} autoComplete="off" aria-describedby={mostra.deQuem ? `${id}-de-dica` : undefined} onChange={(e) => mudar('deQuem')(e.target.value)} />
      </Campo>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Campo id={`${id}-valor`} rotulo="Quanto emprestam" erro={mostra.valor}>
          <InputMoeda id={`${id}-valor`} value={f.valor} onChange={mudar('valor')} descritoPor={mostra.valor ? `${id}-valor-dica` : undefined} />
        </Campo>
        <Campo id={`${id}-juro`} rotulo="Juro por mês, em %" erro={mostra.juro}>
          <Input id={`${id}-juro`} inputMode="decimal" value={f.juro} maxLength={8} placeholder="1,85" autoComplete="off" aria-describedby={mostra.juro ? `${id}-juro-dica` : undefined} onChange={(e) => mudar('juro')(e.target.value)} />
        </Campo>
        <Campo id={`${id}-vezes`} rotulo="Em quantas vezes" erro={mostra.vezes}>
          <Input id={`${id}-vezes`} inputMode="numeric" value={f.vezes} maxLength={3} autoComplete="off" aria-describedby={mostra.vezes ? `${id}-vezes-dica` : undefined} onChange={(e) => mudar('vezes')(e.target.value)} />
        </Campo>
      </div>
      <div role="group" aria-labelledby={`${id}-alem`} className="space-y-2">
        <p id={`${id}-alem`} className="font-semibold">
          O que cobram além do juro
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {DE_DINHEIRO.map(([campo, rotulo]) => (
            <Campo key={campo} id={`${id}-${campo}`} rotulo={rotulo}>
              <InputMoeda id={`${id}-${campo}`} value={f[campo]} onChange={mudar(campo)} descritoPor={`${id}-alem-dica`} />
            </Campo>
          ))}
        </div>
        <p id={`${id}-alem-dica`} className={`text-xs ${texto2}`}>
          Em branco, eu digo que falta. Se a proposta diz que não tem, ponha 0,00.
        </p>
      </div>
      <Dica>Eu só comparo. Não mando proposta a banco nenhum.</Dica>
    </Quadro>
  );
}

function TirarProposta({ p: x, ...p }: Props & { p: PropostaNaTela }) {
  const { envio, mandar } = useEnvio(p);
  return (
    <Quadro
      titulo="Tirar esta proposta?"
      resumo={`${x.nome} · ${emReais(x.totalCentavos)} no total`}
      botao="Tirar"
      perigo
      pronto
      envio={envio}
      aoFechar={p.aoFechar}
      aoEnviar={() => void mandar(() => apiCaixa.tirarProposta(x.id), 'Tirada da comparação.')}
    >
      <p>Ela sai só desta comparação. Com o banco, nada muda.</p>
    </Quadro>
  );
}
