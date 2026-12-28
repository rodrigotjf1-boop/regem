import { ConferiFolhaDto } from './folha.dto';
import { provaDasPortas } from './portas.teste-spec';

// A PORTA DA FOLHA (CD2; V100 e V158): conferir leva só o resumo do que a pessoa viu, nunca um prazo escrito por ela.
const VISTO = '0123456789abcdef0123456789abcdef';
provaDasPortas([['conferi a folha', ConferiFolhaDto, { visto: VISTO }]], {}, { visto: [null, '', 5, VISTO.slice(1), `${VISTO}0`, VISTO.toUpperCase(), { cameras: '30 dias' }] });
