'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import {
  contaDaExclusividade, contaDoForm, corpoDoBoleto, emPorcento, emReais, faltaNaConta, faltaNoBoleto, LETRAS, mesEscrito, noCampo, numerosDaConta, porcentoNoCampo, type FormDaConta, type FormDoBoleto,
  type Resposta,
} from '@/lib/contratos-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { Campo, copiar, Escolhas, ligado } from '@/components/dados-da-loja/pecas';
import { Quadro } from '@/components/conciliacao/quadro';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Label } from '@/components/ui/label';
import { handleApiError } from '@/lib/api';
import { recadoDoPe, useTentativa } from '../fiscalizacao/pecas';
import { Passos } from '../governo/pecas';
import { CampoDeDinheiro, CampoDePorcento, NO_ALTO, Reais, useEnvio, type DoContrato } from './pecas';

// AS CONTAS DE UM CONTRATO: o boleto contra o índice que o contrato manda (CX-12), a proposta de exclusividade com e sem o outro aplicativo (CX-13), a resposta à proposta e
// os três passos de devolver o que é emprestado. O índice é digitado, com o mês e de onde saiu: sem ele, a tela diz que falta. A conta da tela é a mesma do servidor.

export function JanelaDoBoleto({ d, aoEscrever, aoFechar, aoMudar }: DoContrato & { aoEscrever: () => void }) {
  const base = useId();
  const envio = useEnvio({ aoFechar, aoMudar });
  const id = useRef(uuid()).current;
  const p = d.preencher;
  const [f, setF] = useState<FormDoBoleto>(() => ({
    mes: p?.boleto?.mes ?? '', base: noCampo(p?.boleto?.baseCentavos), veio: '', indice: p?.indice ?? '', porcento: '', indiceMes: p?.boleto?.indiceMes ?? '', fonte: '',
  }));
  const muda = (parte: Partial<FormDoBoleto>) => setF((a) => ({ ...a, ...parte }));
  const falta = faltaNoBoleto(f, d.hoje);
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();
  const erros = tentou ? falta : {};
  const conta = contaDoForm(f);
  const guardar = () => {
    tentar();
    if (Object.keys(falta).length || !conta) return;
    void envio.mandar(
      () => apiContratos.reajuste(d.id, corpoDoBoleto(id, d.versao, f)),
      () => {
        aoMudar();
        if (conta.aMaisCentavos <= 0) {
          toast.success(conta.aMaisCentavos ? 'Guardada. O boleto veio menor que a conta.' : 'Guardada. O boleto bateu com a conta.', 8000);
          return aoFechar();
        }
        toast.info(`Guardada. Veio ${emReais(conta.aMaisCentavos)} a mais. Leia o recado e, se quiser, mande.`, 9000);
        aoEscrever();
      },
    );
  };
  return (
    <Quadro titulo="Conferir o boleto do aluguel" botao="Guardar a conta" pronto envio={{ ...envio, erro: recadoDoPe(erros, envio.erro) }} voltarPara={NO_ALTO} aoFechar={aoFechar} aoEnviar={guardar}>
      <div ref={caixa} className="space-y-4">
        <Campo id={`${base}-mes`} rotulo="De que mês é o boleto" erro={erros.mes}>
          <Input id={`${base}-mes`} type="month" className="max-w-52" value={f.mes} onChange={(e) => muda({ mes: e.target.value })} {...ligado(`${base}-mes`, { erro: erros.mes })} />
        </Campo>
        <CampoDeDinheiro id={`${base}-base`} rotulo="Quanto era antes do reajuste" valor={f.base} aoMudar={(v) => muda({ base: v })} erro={erros.base} />
        <CampoDeDinheiro id={`${base}-veio`} rotulo="Quanto veio no boleto" valor={f.veio} aoMudar={(v) => muda({ veio: v })} erro={erros.veio} />
        <Campo id={`${base}-indice`} rotulo="O índice que está no contrato" dica="Por exemplo: IGP-M ou IPCA. Vale o do papel, não outro." erro={erros.indice}>
          <Input id={`${base}-indice`} className="max-w-52" maxLength={LETRAS.indice} autoComplete="off" value={f.indice} onChange={(e) => muda({ indice: e.target.value })} {...ligado(`${base}-indice`, { dica: true, erro: erros.indice })} />
        </Campo>
        <CampoDePorcento id={`${base}-porcento`} rotulo="Quanto ele deu em 12 meses" valor={f.porcento} aoMudar={(v) => muda({ porcento: v })} dica="O Regem não busca o índice: escreva o que você leu." erro={erros.porcento} />
        <Campo id={`${base}-ate`} rotulo="Até que mês" dica="Quase sempre, o mês antes do boleto." erro={erros.indiceMes}>
          <Input id={`${base}-ate`} type="month" className="max-w-52" value={f.indiceMes} onChange={(e) => muda({ indiceMes: e.target.value })} {...ligado(`${base}-ate`, { dica: true, erro: erros.indiceMes })} />
        </Campo>
        <Campo id={`${base}-fonte`} rotulo="De onde você tirou" dica="Por exemplo: o site da FGV, o do IBGE ou o próprio boleto." erro={erros.fonte}>
          <Input id={`${base}-fonte`} maxLength={LETRAS.fonte} autoComplete="off" value={f.fonte} onChange={(e) => muda({ fonte: e.target.value })} {...ligado(`${base}-fonte`, { dica: true, erro: erros.fonte })} />
        </Campo>
        {conta && !Object.keys(falta).length && (
          <Faixa tom={conta.aMaisCentavos > 0 ? 'aviso' : 'ok'} aoVivo>
            <p className="break-words">
              Com {f.indice.trim()} de {emPorcento(conta.indiceCentesimos)} até {mesEscrito(f.indiceMes)}, daria <Reais centavos={conta.certoCentavos} forte />.{' '}
              {conta.aMaisCentavos > 0 ? (
                <>
                  Veio <Reais centavos={conta.aMaisCentavos} forte /> a mais.
                </>
              ) : conta.aMaisCentavos < 0 ? (
                <>
                  Veio <Reais centavos={-conta.aMaisCentavos} forte /> a menos.
                </>
              ) : (
                'Bateu com o boleto.'
              )}
            </p>
          </Faixa>
        )}
        <p className={texto2}>Guardar a conta não paga nem segura o boleto: isso é com você, em Financeiro › Contas a pagar.</p>
      </div>
    </Quadro>
  );
}

type Vendas = { mes: string; vendas: { nome: string; centavos: number }[] };
export function JanelaDaConta({ d, aoFechar, aoMudar }: DoContrato) {
  const base = useId();
  const envio = useEnvio({ aoFechar, aoMudar });
  const dados = d.preencher?.dados;
  const antes = dados?.conta;
  const [f, setF] = useState<FormDaConta>(() => ({
    ondeFica: antes?.ondeFica ?? '', vendeFica: antes ? (antes.vendeOndeFicaCentavos / 100).toFixed(2) : '', ondeSai: antes?.ondeSai ?? '', vendeSai: antes ? (antes.vendeOndeSaiCentavos / 100).toFixed(2) : '',
    sobra: porcentoNoCampo(antes?.sobraCentesimos), menos: porcentoNoCampo(dados?.menosComissaoCentesimos),
  }));
  const muda = (parte: Partial<FormDaConta>) => setF((a) => ({ ...a, ...parte }));
  // O que o Regem já sabe da venda do último mês fechado: um atalho para preencher. Sem ele, a pessoa escreve.
  const [vendas, setVendas] = useState<Vendas | null>(null);
  const ler = useRef(soAMaisNova()).current;
  useEffect(() => {
    void ler(() => apiContratos.vendasPorAplicativo(d.id), setVendas, () => setVendas(null));
    return () => ler.invalidar();
  }, [d.id, ler]);

  const falta = faltaNaConta(f);
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();
  const erros = tentou ? falta : {};
  const n = Object.keys(falta).length ? null : numerosDaConta(f);
  const r = n && contaDaExclusividade(n);
  const guardar = () => {
    tentar();
    if (!n) return;
    void envio.mandar(
      () => apiContratos.conta(d.id, d.versao, { ondeFica: f.ondeFica.trim(), ondeSai: f.ondeSai.trim(), ...n }),
      () => {
        toast.success('Conta guardada. Ela entra na pasta do advogado.', 7000);
        aoMudar();
        aoFechar();
      },
    );
  };
  const atalhos = (onde: 'ondeFica' | 'ondeSai', vende: 'vendeFica' | 'vendeSai') =>
    !!vendas?.vendas.length && (
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-xs ${texto2}`}>Em {mesEscrito(vendas.mes)}:</span>
        {vendas.vendas.map((v) => (
          <Button key={v.nome} type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => muda({ [onde]: v.nome, [vende]: (v.centavos / 100).toFixed(2) })}>
            {v.nome}, <Reais centavos={v.centavos} />
          </Button>
        ))}
      </div>
    );
  return (
    <Quadro titulo="A conta de um mês" botao="Guardar a conta" pronto envio={{ ...envio, erro: recadoDoPe(erros, envio.erro) }} voltarPara={NO_ALTO} aoFechar={aoFechar} aoEnviar={guardar}>
      <div ref={caixa} className="space-y-4">
        <p>O que a loja ganha com a comissão menor, contra o que deixa de vender no aplicativo de que sai.</p>
        <Campo id={`${base}-fica`} rotulo="Em qual a loja fica" erro={erros.ondeFica}>
          <Input id={`${base}-fica`} maxLength={LETRAS.lugar} autoComplete="off" value={f.ondeFica} onChange={(e) => muda({ ondeFica: e.target.value })} {...ligado(`${base}-fica`, { erro: erros.ondeFica })} />
        </Campo>
        {atalhos('ondeFica', 'vendeFica')}
        <CampoDeDinheiro id={`${base}-vende-fica`} rotulo="Quanto vende nele por mês" valor={f.vendeFica} aoMudar={(v) => muda({ vendeFica: v })} erro={erros.vendeFica} />
        <CampoDePorcento id={`${base}-menos`} rotulo="Quantos pontos a menos de comissão" sufixo="pontos" valor={f.menos} aoMudar={(v) => muda({ menos: v })} erro={erros.menos} />
        <Campo id={`${base}-sai`} rotulo="De qual a loja sai" erro={erros.ondeSai}>
          <Input id={`${base}-sai`} maxLength={LETRAS.lugar} autoComplete="off" value={f.ondeSai} onChange={(e) => muda({ ondeSai: e.target.value })} {...ligado(`${base}-sai`, { erro: erros.ondeSai })} />
        </Campo>
        {atalhos('ondeSai', 'vendeSai')}
        <CampoDeDinheiro id={`${base}-vende-sai`} rotulo="Quanto vende nele por mês" valor={f.vendeSai} aoMudar={(v) => muda({ vendeSai: v })} erro={erros.vendeSai} />
        <CampoDePorcento id={`${base}-sobra`} rotulo="Quanto sobra de cada venda nele" valor={f.sobra} aoMudar={(v) => muda({ sobra: v })} dica="Depois da comida, da embalagem e das taxas. Por exemplo: 22." erro={erros.sobra} />
        {r && (
          <Faixa tom={r.diferencaCentavos < 0 ? 'aviso' : 'info'} aoVivo>
            <Pares>
              <Par rotulo="Economiza na comissão">
                <Reais centavos={r.economizaCentavos} />
              </Par>
              <Par rotulo="Deixa de ganhar">
                <Reais centavos={r.perdeCentavos} />
              </Par>
              <Par rotulo="No mês">
                <Reais centavos={r.diferencaCentavos} forte />
              </Par>
            </Pares>
          </Faixa>
        )}
        <p className={texto2}>A conta não sabe se os clientes de um passam para o outro. Quem decide é você.</p>
      </div>
    </Quadro>
  );
}

/** A resposta à proposta: o texto fica pronto, e quem manda é a pessoa, no portal de quem propôs. */
export function JanelaResponder({ d, aoFechar }: DoContrato) {
  const base = useId();
  const opcoes = useRef(d.preencher?.respostas ?? []).current;
  const [qual, setQual] = useState<Resposta | null>(null);
  const [texto, setTexto] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [lendo, setLendo] = useState(false);
  const escrever = async () => {
    if (!qual || lendo) return;
    setLendo(true);
    setErro('');
    try {
      setTexto((await apiContratos.resposta(d.id, qual)).texto);
      setTimeout(() => document.getElementById(`${base}-texto`)?.focus(), 0);
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui escrever agora. Tente de novo.'));
    } finally {
      setLendo(false);
    }
  };
  return (
    <Dialogo
      titulo="Responder à proposta"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={NO_ALTO}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={() => (texto === null ? aoFechar() : setTexto(null))}>
            Voltar
          </Button>
          {texto === null ? (
            <Button type="button" className={BOTAO_DO_PE} disabled={!qual || lendo} onClick={() => void escrever()}>
              {lendo ? 'Escrevendo…' : 'Escrever'}
            </Button>
          ) : (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => void copiar(texto, 'Copiada. É só colar no portal.')}>
              Copiar o texto
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {texto === null ? (
          <Escolhas legenda="A sua resposta" opcoes={opcoes.map((o) => ({ v: o.valor, rotulo: o.nome, dica: o.detalhe }))} valor={qual} aoMudar={setQual} />
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor={`${base}-texto`}>Pode mudar antes de copiar</Label>
            <textarea id={`${base}-texto`} rows={8} className={AREA_DE_TEXTO} value={texto} onChange={(e) => setTexto(e.target.value)} />
          </div>
        )}
        <p className={texto2}>Quem responde é você, no portal de quem fez a proposta. O Regem não aceita nem recusa nada.</p>
        {erro && (
          <Faixa tom="critico" aoVivo>
            {erro}
          </Faixa>
        )}
      </div>
    </Dialogo>
  );
}

const PASSOS_DA_DEVOLUCAO = [
  { texto: 'Peça a retirada por escrito', detalhe: 'Eu escrevo, você manda.' },
  { texto: 'Tire foto antes de ele sair', detalhe: 'De todos os lados e ligado.' },
  { texto: 'Peça o papel da retirada', detalhe: 'Com o dia, a hora e o nome de quem levou.' },
] as const;

export function JanelaDevolver({ nome, aoEscrever, aoFechar }: { nome: string; aoEscrever: () => void; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo={`Devolver: ${nome}`}
      aoFechar={aoFechar}
      voltarPara={NO_ALTO}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} onClick={aoEscrever}>
            Escrever o pedido
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <Passos passos={PASSOS_DA_DEVOLUCAO} />
        <p className={texto2}>Quando ele sair da loja, o presidente marca &quot;Acabou para a loja&quot;.</p>
      </div>
    </Dialogo>
  );
}
