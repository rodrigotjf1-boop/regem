import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ehTravaDeEndereco, QUER_CONFERIR_ENDERECO, TIPO_FORA_DA_AREA } from '../../common/conferir-endereco';
import { nivelPadraoDoTipo } from '../../common/triagem';
import { TIPOS_DO_CHAMADO } from '../atendimento/abrir-chamado';
import { ROTULO_DO_TIPO } from '../atendimento/gestor-whatsapp';
import { grupoDoPlacar } from '../atendimento/numeros';
import { metrosForaDasAreas } from '../cardapio/area-de-entrega';
import { recusaDaTrava } from '../pedido-trava/pedido-trava';
import { lerAjusteDoAnotaAi } from './cuidados-anotaai.service';
import { bairroMarcadoEmParte, distanciaEscrita, enderecoComparavel, LONGE_DEMAIS_M, pedeConferencia, pontoDoAnotaAi, textoDoCaso } from './endereco-fora-da-area';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ENDEREÇO DO ANOTA AI FORA DA ÁREA (o "sim" do dono, 28/12/2026) — a regra, sem banco. Um quadrado de ~2,2 km de lado em volta de
// (-22,90, -43,20): 0,005 grau de latitude = 557 m.
const area = (o: Partial<Record<string, unknown>> = {}): any => ({
  id: 'a1',
  nome: 'Centro',
  poligono: [[-22.91, -43.21], [-22.91, -43.19], [-22.89, -43.19], [-22.89, -43.21]],
  ativo: true,
  ordem: 0,
  ...o,
});
const DENTRO = { lat: -22.9, lng: -43.2 };
const PERTO = { lat: -22.885, lng: -43.2 }; // 557 m ao norte da borda
const LONGE = { lat: -22.86, lng: -43.2 }; // 3,3 km

describe('o endereço do pedido do Anota AI', () => {
  it('a distância até as áreas no ar: 0 dentro, metros fora; sem área que valha, não se sabe', () => {
    expect(metrosForaDasAreas([area()], DENTRO.lat, DENTRO.lng)).toBe(0);
    expect(Math.round(metrosForaDasAreas([area()], PERTO.lat, PERTO.lng)!)).toBe(557);
    // A mais perto das duas, e a que não está no ar não conta.
    const outra = area({ id: 'a2', poligono: [[-22.884, -43.21], [-22.884, -43.19], [-22.87, -43.19], [-22.87, -43.21]] });
    expect(Math.round(metrosForaDasAreas([area(), outra], PERTO.lat, PERTO.lng)!)).toBe(111);
    expect(Math.round(metrosForaDasAreas([area(), { ...outra, ativo: false }], PERTO.lat, PERTO.lng)!)).toBe(557);
    for (const lista of [[], [area({ ativo: false })], [area({ poligono: [] })]]) expect(metrosForaDasAreas(lista, DENTRO.lat, DENTRO.lng)).toBeNull();
    expect(metrosForaDasAreas([area()], NaN, -43.2)).toBeNull();
  });

  it('o ponto que o Anota AI manda: número ou texto, solto ou dentro do `info`; vazio, zerado ou impossível não vale', () => {
    const raw = (coordinates: any) => ({ deliveryAddress: { coordinates } });
    expect(pontoDoAnotaAi(raw({ latitude: -22.9, longitude: -43.2 }))).toEqual(DENTRO);
    expect(pontoDoAnotaAi({ info: raw({ latitude: '-22.9', longitude: '-43.2' }) })).toEqual(DENTRO);
    for (const c of [null, {}, { latitude: 0, longitude: 0 }, { latitude: '', longitude: '' }, { latitude: null, longitude: null }, { latitude: 95, longitude: 10 }])
      expect(pontoDoAnotaAi(raw(c))).toBeNull();
    expect(pontoDoAnotaAi(null)).toBeNull();
  });

  it('o bairro que a loja marcou como atendido só em parte: pelo texto do pedido ou pela lista da loja', () => {
    const lista = ['Jardim Azul', 'Vila Verde (Parcial Consultar area)', null];
    expect(bairroMarcadoEmParte('Vila Verde (Parcial Consultar area)', [])).toBe(true);
    expect(bairroMarcadoEmParte('vila  VERDE', lista)).toBe(true);
    for (const b of ['Jardim Azul', 'Vila Verde Nova', '', null]) expect(bairroMarcadoEmParte(b, lista)).toBe(false);
  });

  it('quando pede conferência: fora por pouco; longe demais ou sem ponto, só no bairro atendido em parte; dentro, nunca', () => {
    const pede = (ponto: any, bairro = 'Jardim Azul', areas = [area()]) =>
      pedeConferencia({ ponto, bairro, areas, bairrosDaLoja: ['Jardim Azul', 'Vila Verde (parcial)'] });
    expect(pede(PERTO)).toMatchObject({ motivo: 'fora' });
    expect(pede(DENTRO)).toBeNull();
    expect(pede(DENTRO, 'Vila Verde')).toBeNull(); // dentro da área: o bairro cortado não importa
    expect(pede(LONGE)).toBeNull(); // o ponto errado no mapa, num bairro que a loja atende inteiro
    expect(pede(null)).toBeNull();
    for (const p of [LONGE, null]) expect(pede(p, 'Vila Verde')).toEqual({ motivo: 'bairro_em_parte', metros: null });
    expect(pede(PERTO, 'Jardim Azul', [])).toBeNull(); // a loja sem área desenhada
    // O limite vale até a borda dele.
    const quase = { lat: -22.89 + (LONGE_DEMAIS_M - 1) / 111_320, lng: -43.2 };
    const passou = { lat: -22.89 + (LONGE_DEMAIS_M + 1) / 111_320, lng: -43.2 };
    expect([pede(quase)?.motivo, pede(passou)]).toEqual(['fora', null]);
  });

  it('o texto do caso: o porquê, o que a cozinha faz, o que a equipe faz, e que o Regem não cancela sozinho', () => {
    const fora = textoDoCaso({ motivo: { motivo: 'fora', metros: 557.3 }, bairro: 'Jardim Azul', ate: '20:15' });
    expect(fora).toContain('fora da área de entrega, a uns 560 metros da borda');
    expect(fora).toContain('A cozinha recebeu o aviso e espera até 20:15; depois, o pedido segue.');
    expect(fora).toContain('o Regem não cancela sozinho');
    const parte = textoDoCaso({ motivo: { motivo: 'bairro_em_parte', metros: null }, bairro: 'Vila Verde', ate: null });
    expect(parte).toContain('A loja só entrega em parte de Vila Verde');
    expect(parte).not.toContain('cozinha');
    expect([distanciaEscrita(3), distanciaEscrita(994), distanciaEscrita(1234)]).toEqual(['10 metros', '990 metros', '1,2 km']);
    expect(enderecoComparavel('R. São  João, ')).toBe('r sao joao');
  });

  it('a pausa se reconhece pelo mesmo texto na tela, e a recusa do "Pronto" diz o que fazer', () => {
    const daTela = readFileSync(join(__dirname, '../../../../frontend/src/lib/pausa-do-endereco.ts'), 'utf8');
    expect(daTela).toContain(`export const QUER_CONFERIR_ENDERECO = '${QUER_CONFERIR_ENDERECO}';`);
    expect([ehTravaDeEndereco(` ${QUER_CONFERIR_ENDERECO} `), ehTravaDeEndereco('➕ 1 Batata'), ehTravaDeEndereco(null)]).toEqual([true, false, false]);
    const t = { id: 'x', ate: new Date('2026-12-28T23:15:00Z') } as any;
    expect(recusaDaTrava({ ...t, quer: QUER_CONFERIR_ENDERECO }).message).toBe(
      'O endereço deste pedido parece fora da área de entrega (a cozinha espera até 20:15). Confira no mapa e libere o pedido, ou cancele.',
    );
    expect(recusaDaTrava({ ...t, quer: '➕ 1 Batata' }).message).toContain('O cliente está alterando este pedido');
  });

  it('o tipo do caso: aceito, muito urgente, com nome próprio e fora do placar', () => {
    expect(TIPOS_DO_CHAMADO).toContain(TIPO_FORA_DA_AREA);
    expect(nivelPadraoDoTipo(TIPO_FORA_DA_AREA)).toBe(2);
    expect(ROTULO_DO_TIPO[TIPO_FORA_DA_AREA]).toBe('Endereço fora da área');
    expect(grupoDoPlacar({ tipo: TIPO_FORA_DA_AREA } as any)).toBeNull();
  });

  it('os ajustes: o ausente fica de fora, e só verdadeiro ou falso entra', () => {
    expect(lerAjusteDoAnotaAi({ avisaPronto: true })).toEqual({ avisaPronto: true });
    expect(lerAjusteDoAnotaAi({ avisaPronto: 'false', confereArea: true, outro: 1 })).toEqual({ avisaPronto: false, confereArea: true });
    expect(lerAjusteDoAnotaAi(null)).toEqual({});
    for (const v of [null, 1, 'sim', '']) expect(() => lerAjusteDoAnotaAi({ confereArea: v })).toThrow('confereArea');
  });
});
