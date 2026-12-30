'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiAplicativos } from '@/lib/api-aplicativos';
import { prepararFotoParaOIfood } from '@/lib/conferencia-apps';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { junta, NO, O, type LinhaDaTela, type PausaDaLoja, type QuandoNaoAbre, type Resultado, type Vitrine } from '@/lib/lojas-nos-aplicativos';
import type { PinDaPagina } from '@/lib/mister-link';
import { Quadro } from '@/components/conciliacao/quadro';
import { Escolha } from '@/components/cozinha/pecas';
import { Marca } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { ImageUpload } from '@/components/ui/image-upload';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { useEnvioDoDialogo, type Acoes } from './acoes';

// AS DECISÕES DE "ARRUMAR NOS APLICATIVOS" (AP-1, AP-4, AP-5, AP-6 e AP-14). O que muda dinheiro, horário, foto ou a loja inteira mostra antes o
// que o cliente vai ver e pede o PIN de aprovação; o servidor confere tudo de novo, e lê o aplicativo depois.

/** Para onde o foco vai quando o botão que abriu já saiu da tela. */
export const ID_DO_TITULO = 'aplicativos-titulo';

type DoDialogo = {
  acoes: Acoes;
  /** O que o servidor respondeu, para quem abriu fechar a gaveta. Nulo: saiu sem responder. */
  aoFechar: (como: Resultado['como'] | null) => void;
};
type ComLinha = DoDialogo & { linha: LinhaDaTela };

/** O que o cliente vai ver: hoje de um lado, depois do outro. */
export function HojeEDepois({ hoje, depois }: { hoje: readonly Vitrine[]; depois: readonly Vitrine[] }) {
  const lado = (rotulo: string, l: readonly Vitrine[]) => (
    <div className="min-w-0 flex-1 basis-44 space-y-2">
      <h4 className={`text-xs font-bold ${texto2}`}>{rotulo}</h4>
      {l.map((v) => (
        <div key={`${v.valor} ${v.sub}`} className="min-w-0 rounded-md border border-border bg-secondary p-3 text-sm">
          <b className="block break-words">{v.titulo}</b>
          <span className="block break-words font-mono text-base font-bold">{v.valor}</span>
          {v.sub && <span className={`block break-words text-xs ${texto2}`}>{v.sub}</span>}
        </div>
      ))}
    </div>
  );
  return (
    <div className="flex flex-wrap gap-3">
      {lado('Hoje', hoje)}
      {lado('Depois', depois)}
    </div>
  );
}

export function AcertarOPreco({ linha, acoes, aoFechar }: ComLinha) {
  const p = usePin(apiAplicativos.pin);
  const envio = useEnvioDoDialogo({ acoes, p, aoFechar });
  const previa = linha.gaveta.partes.find((x) => x.previa)?.previa;
  const { noApp, noRegem } = linha.visto;
  const onde = NO[linha.onde[0]];
  const pronto = p.completo && !p.travado && noApp !== undefined && noRegem !== undefined;
  const mandar = () => {
    if (pronto) void envio.mandar(() => apiAplicativos.acertar({ id: linha.id, de: noApp, para: noRegem, pin: p.pin }));
  };
  return (
    <Quadro titulo={`Acertar o preço ${onde}`} resumo="É assim que o cliente vai ver:" botao="Acertar" pronto={pronto} envio={envio} p={p} aoFechar={() => aoFechar(null)} aoEnviar={mandar} voltarPara={ID_DO_TITULO}>
      {previa && <HojeEDepois {...previa} />}
      <p className={`break-words ${texto2}`}>O preço de depois é o do cadastro. Quando {O[linha.onde[0]]} responder, eu leio de novo para conferir.</p>
      <BlocoDoPin p={p} id="aplicativos-pin" oQue="Acertar o preço" aoConfirmar={mandar} />
    </Quadro>
  );
}

type DaFoto = ComLinha & { /** A que o produto já tem no cadastro. */ fotoDoRegem: string | null; relerProdutos: () => void };
export function PorAFoto({ linha, fotoDoRegem, relerProdutos, acoes, aoFechar }: DaFoto) {
  const p = usePin(apiAplicativos.pin);
  const envio = useEnvioDoDialogo({ acoes, p, aoFechar });
  const [nova, setNova] = useState('');
  const temFoto = !!linha.visto.temFoto;
  // A cópia que vai ao iFood sai da foto do cadastro: a que a página leu ao abrir pode já não ser a de agora.
  const reler = useRef(relerProdutos);
  reler.current = relerProdutos;
  useEffect(() => {
    if (temFoto) reler.current();
  }, [temFoto]);
  const aFoto = nova || (temFoto ? fotoDoRegem : null);
  const pronto = p.completo && !p.travado && (!!nova || temFoto);
  const noIfood = linha.onde.includes('ifood');
  const lugares = [...linha.onde.map((a) => O[a]), ...(nova ? ['o cardápio digital'] : [])];
  const mandar = () => {
    if (!pronto) return;
    void envio.mandar(async () => {
      // O iFood só aceita a foto quadrada: a que não é vai numa cópia, pelo centro. A do Regem não muda.
      const copia = noIfood && aFoto ? await prepararFotoParaOIfood(aFoto) : {};
      if ('erro' in copia) throw new ApiError({ status: 422, message: copia.erro });
      const r = await apiAplicativos.foto({ ids: linha.ids, temFoto, ...(nova ? { imagemRef: nova } : {}), ...(copia.imagem ? { quadrada: copia.imagem } : {}), pin: p.pin });
      if (nova) relerProdutos();
      return r;
    });
  };
  return (
    <Quadro
      titulo={`Pôr a foto: ${linha.nome}`}
      resumo={temFoto ? `O Regem já tem a foto deste prato. Falta ${junta(linha.onde.map((a) => NO[a]))}.` : 'A foto tem de ser do prato da loja, tirada de verdade.'}
      botao="Pôr a foto"
      pronto={pronto}
      envio={envio}
      p={p}
      aoFechar={() => aoFechar(null)}
      aoEnviar={mandar}
      voltarPara={ID_DO_TITULO}
    >
      {temFoto && fotoDoRegem && !nova && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fotoDoRegem} alt={`A foto de ${linha.nome} no Regem`} className="h-32 w-32 rounded-md border border-border object-cover" />
      )}
      <div className="space-y-1">
        <Label htmlFor="aplicativos-foto">{temFoto ? 'Trocar por outra' : 'A foto'}</Label>
        <ImageUpload id="aplicativos-foto" value={nova || undefined} onChange={setNova} alt={`A foto nova de ${linha.nome}`} maxDim={2400} accept="image/png,image/jpeg" />
      </div>
      <p className={`break-words ${texto2}`}>
        Vai para {junta(lugares)}.{noIfood && ' No iFood ela aparece quadrada, com o centro da foto.'}
      </p>
      <BlocoDoPin p={p} id="aplicativos-pin" oQue="Pôr a foto" aoConfirmar={mandar} />
    </Quadro>
  );
}

export function EDeProposito({ linha, perguntoEm, acoes, aoFechar }: ComLinha & { perguntoEm: string }) {
  const envio = useEnvioDoDialogo({ acoes, aoFechar });
  const [prazo, setPrazo] = useState<'sempre' | '30dias'>('sempre');
  return (
    <Quadro
      titulo="É de propósito?"
      resumo={`${linha.nome}, ${linha.onde.length > 1 ? '' : 'só '}${junta(linha.onde.map((a) => NO[a]))}.`}
      botao="Guardar"
      pronto
      envio={envio}
      aoFechar={() => aoFechar(null)}
      aoEnviar={() => void envio.mandar(() => apiAplicativos.deProposito(linha.ids, prazo))}
      voltarPara={ID_DO_TITULO}
    >
      <Escolha
        rotulo="Até quando"
        valor={prazo}
        aoMudar={setPrazo}
        opcoes={[
          { id: 'sempre', nome: 'Sempre', texto: linha.assunto === 'horario' ? 'Deixo de mostrar esta diferença de horário' : 'Deixo de mostrar este produto neste lugar' },
          { id: '30dias', nome: 'Só por 30 dias', texto: `Pergunto de novo em ${perguntoEm}` },
        ]}
      />
    </Quadro>
  );
}

const NAO_PEDE_O_PIN = (): Promise<PinDaPagina> => Promise.resolve({ tipo: 'aprovacao', frase: null });
/** "A Loja Norte não abre hoje?": só hoje, até a pessoa dizer, ou nunca neste dia, que muda o horário e pede o PIN. */
export function HojeNaoAbre({ linha, acoes, aoFechar }: ComLinha) {
  const escolhas = linha.escolhas ?? [];
  const p = usePin(escolhas.some((e) => e.pin) ? apiAplicativos.pin : NAO_PEDE_O_PIN);
  const [quando, setQuando] = useState<QuandoNaoAbre>('hoje');
  const pedeOPin = !!escolhas.find((e) => e.quando === quando)?.pin;
  const envio = useEnvioDoDialogo({ acoes, p: pedeOPin ? p : undefined, aoFechar });
  const pronto = !pedeOPin || (p.completo && !p.travado);
  const mandar = () => {
    if (pronto) void envio.mandar(() => apiAplicativos.hojeNaoAbre(linha.id, quando, pedeOPin ? p.pin : undefined));
  };
  return (
    <Quadro
      titulo={`${linha.loja} não abre hoje?`}
      resumo={`É só ${NO[linha.onde[0]]}: os outros lugares seguem como estão.`}
      botao="Guardar"
      pronto={pronto}
      envio={envio}
      p={pedeOPin ? p : undefined}
      aoFechar={() => aoFechar(null)}
      aoEnviar={mandar}
      voltarPara={ID_DO_TITULO}
    >
      <Escolha
        rotulo="Quando"
        valor={quando}
        aoMudar={(q) => {
          setQuando(q);
          envio.setErro('');
        }}
        opcoes={escolhas.map((e) => ({ id: e.quando, nome: e.titulo, texto: e.texto }))}
      />
      {pedeOPin && <BlocoDoPin p={p} id="aplicativos-pin" oQue="Mudar o horário da loja" aoConfirmar={mandar} />}
    </Quadro>
  );
}

/** Depois do Portal: aqui só se anota o dia, e o Regem confere sozinho. */
export function JaMudei({ linha, acoes, aoFechar }: ComLinha) {
  const envio = useEnvioDoDialogo({ acoes, aoFechar });
  const hoje = hojeNaLoja();
  const [em, setEm] = useState(hoje);
  const pronto = /^\d{4}-\d{2}-\d{2}$/.test(em) && em <= hoje;
  return (
    <Quadro
      titulo={`Já mudei: ${linha.nome}`}
      botao="Guardar"
      pronto={pronto}
      envio={envio}
      aoFechar={() => aoFechar(null)}
      aoEnviar={() => void envio.mandar(() => apiAplicativos.jaMudei(linha.id, em))}
      voltarPara={ID_DO_TITULO}
    >
      <div className="space-y-1">
        <Label htmlFor="aplicativos-mudei-em">Mudei em</Label>
        <Input id="aplicativos-mudei-em" type="date" max={hoje} value={em} data-foco-inicial onChange={(e) => setEm(e.target.value)} aria-describedby="aplicativos-como-confiro" />
      </div>
      <p id="aplicativos-como-confiro" className={`break-words ${texto2}`}>
        {linha.comoConfiro ?? 'Na próxima leitura eu confiro.'}
      </p>
    </Quadro>
  );
}

/** Pausar a loja inteira pede o PIN (AP-5); reabrir é um toque, no quadro. */
export function PausarALoja({ loja, pausa, acoes, aoFechar }: DoDialogo & { loja: string; pausa: PausaDaLoja }) {
  const p = usePin(apiAplicativos.pin);
  const envio = useEnvioDoDialogo({ acoes, p, aoFechar });
  const [quais, setQuais] = useState(() => pausa.pausaveis.map((x) => x.aplicativo));
  const [motivo, setMotivo] = useState('');
  const [texto, setTexto] = useState('');
  const [tempo, setTempo] = useState<'30min' | 'ate_fechar'>('30min');
  const semMotivo = !motivo || (motivo === 'outro' && !texto.trim());
  const pronto = quais.length > 0 && !semMotivo && p.completo && !p.travado;
  const mandar = () => {
    if (pronto) void envio.mandar(() => apiAplicativos.pausarLoja({ aplicativos: quais, motivo, ...(motivo === 'outro' ? { motivoTexto: texto.trim() } : {}), tempo, pin: p.pin }));
  };
  return (
    <Quadro titulo={`Pausar ${loja}`} resumo="A loja inteira para de receber pedido nos aplicativos que você marcar." botao="Pausar a loja" pronto={pronto} envio={envio} p={p} aoFechar={() => aoFechar(null)} aoEnviar={mandar} voltarPara={ID_DO_TITULO}>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">Onde</legend>
        {pausa.pausaveis.map((x) => (
          <Marca key={x.aplicativo} id={`aplicativos-pausar-${x.aplicativo}`} marcada={quais.includes(x.aplicativo)} aoMudar={(v) => setQuais((l) => (v ? [...l, x.aplicativo] : l.filter((y) => y !== x.aplicativo)))}>
            {x.nome}
          </Marca>
        ))}
      </fieldset>
      <div className="space-y-1">
        <Label htmlFor="aplicativos-motivo">Motivo</Label>
        <Select id="aplicativos-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
          <option value="">Escolha o motivo</option>
          {pausa.motivos.map((m) => (
            <option key={m.motivo} value={m.motivo}>
              {m.rotulo}
            </option>
          ))}
        </Select>
      </div>
      {motivo === 'outro' && (
        <div className="space-y-1">
          <Label htmlFor="aplicativos-motivo-texto">Escreva o motivo</Label>
          <Input id="aplicativos-motivo-texto" value={texto} maxLength={pausa.motivoTextoMax} autoComplete="off" onChange={(e) => setTexto(e.target.value)} />
        </div>
      )}
      <Escolha
        rotulo="Por quanto tempo"
        valor={tempo}
        aoMudar={setTempo}
        opcoes={[
          { id: '30min', nome: '30 minutos', texto: 'Depois disso a loja volta sozinha' },
          ...(pausa.fecha ? [{ id: 'ate_fechar' as const, nome: 'Até fechar', texto: `Hoje a loja fecha às ${pausa.fecha}` }] : []),
        ]}
      />
      <p className={`break-words ${texto2}`}>Reabrir antes é um toque, aqui mesmo.</p>
      <BlocoDoPin p={p} id="aplicativos-pin" oQue="Pausar a loja inteira" aoConfirmar={mandar} />
    </Quadro>
  );
}
