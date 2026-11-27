export const GLYPH = { LPAREN: '(', RPAREN: ')', LBRACKET: '[', RBRACKET: ']' }
export const TYPE_OF_GLYPH = { '(': 'LPAREN', ')': 'RPAREN', '[': 'LBRACKET', ']': 'RBRACKET' }
export const isOpenType = (t) => t === 'LPAREN' || t === 'LBRACKET'
export const isCloseType = (t) => t === 'RPAREN' || t === 'RBRACKET'
export const closerTypeFor = (openType) => (openType === 'LPAREN' ? 'RPAREN' : 'RBRACKET')
export const glyphOf = (type) => GLYPH[type]
