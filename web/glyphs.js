// 16x16 pixel pictures for desktop icons. Each row is one line of pixels; a letter is a colour from PAL,
// "." is empty. A service with no picture picked shows its own favicon.
(function () {
  var PAL = {
    k: '#262348', w: '#fffaf1', p: '#ff8fc4', l: '#d9ccf7', L: '#9b86d6', m: '#98e5db',
    y: '#ffd966', b: '#8ec5ff', B: '#3b82d6', g: '#9be38a', G: '#3cae5a', o: '#ffb070',
  };
  var _ = '................';
  var ART = {
    git: ['....kkkkkkkk....', '...kmmmmmmmmk...', '..kmmkkmmmmmmk..', '..kmkmmkmmmmmk..', '..kmkmmkkkkkmk..', '..kmmkkmmmmkmk..', '..kmmmkmmmmkmk..', '..kmmmkmmmmkmk..', '..kmmmkmmmkkmk..', '..kmmmkmmkmmkk..', '..kmmkkkmkmmkk..', '..kmkmmkmmkkmk..', '..kmmkkmmmmmmk..', '...kmmmmmmmmk...', '....kkkkkkkk....', _],
    list: [_, '..kkkkkkkkkkkk..', '..kyyyyyyyyyyk..', '..kkkkkkkkkkkk..', '..kwwwwwwwwwwk..', '..kwkkwwwwwwwk..', '..kwkkwkkkkkwk..', '..kwwwwwwwwwwk..', '..kwkkwwwwwwwk..', '..kwkkwkkkkkwk..', '..kwwwwwwwwwwk..', '..kwkkwwwwwwwk..', '..kwkkwkkkkwwk..', '..kwwwwwwwwwwk..', '..kkkkkkkkkkkk..', _],
    board: [_, '.kkkkkkk.kkkkkk.', '.kpppppkkkllllk.', '.kpwwwpkkklwwlk.', '.kpppppkkkllllk.', '.kpwwwpkkklwwlk.', '.kpppppkkkllllk.', '.kpwwwpkkklwwlk.', '.kpppppkkkllllk.', '.kpwwwpkkklwwlk.', '.kpppppkkkllllk.', '.kpwwwpkkklwwlk.', '.kpppppkkkllllk.', '.kkkkkkkkkkkkkk.', '......kkkk......', _],
    bulb: [_, '.....kkkkkk.....', '....kyyyyyyk....', '...kyyyyyyyyk...', '..kyyykyykyyyk..', '..kyyykyykyyyk..', '..kyyyyyyyyyyk..', '..kyykyyyykyyk..', '..kyyykkkkyyyk..', '...kyyyyyyyyk...', '....kyyyyyyk....', '.....kmmmmk.....', '.....kkkkkk.....', '.....kmmmmk.....', '......kkkk......', _],
    music: [_, '.......kkkkkkk..', '.......kbbbbbk..', '.......kkkkkbk..', '.......k....bk..', '.......k....bk..', '.......k....bk..', '.......k....bk..', '.......k....bk..', '...kkkkk.kkkkk..', '..kBBBBk.kBBBk..', '..kBBBBkkBBBBk..', '..kBBBBkkBBBBk..', '...kkkk..kkkk...', _, _],
    code: [_, '..kkkkkkkkkkkk..', '.kLLLLLLLLLLLLk.', '.kLkkkkkkkkkkLk.', '.kLkwwwwwwwwkLk.', '.kLkwGwwwwwwkLk.', '.kLkwGGwwwwwkLk.', '.kLkwGGGwwwwkLk.', '.kLkwGGwwwwwkLk.', '.kLkwGwwwwkwkLk.', '.kLkwwwwwwwwkLk.', '.kLkkkkkkkkkkLk.', '.kLLLLLLLLLLLLk.', '..kkkkkkkkkkkk..', '.....kkkkkk.....', '....kkkkkkkk....'],
    globe: [_, '.....kkkkkk.....', '...kkbbmbbbkk...', '..kbbmmmbbbbbk..', '..kbmmmmbbmmbk..', '.kbbbmmbbbmmmbk.', '.kbbbbmbbbbmmbk.', '.kbbbbbbbbbbbbk.', '.kbbmmbbbbbbbbk.', '.kbmmmmbbbbmbbk.', '..kbmmmbbbmmbk..', '..kbbmbbbbbbbk..', '...kkbbbbbbkk...', '.....kkkkkk.....', _, _],
    chart: [_, '.kkkkkkkkkkkkkk.', '.kwwwwwwwwwwwwk.', '.kwwwwwwwwwkkwk.', '.kwwwwwwwwwkpwk.', '.kwwwwwkkwwkpwk.', '.kwwwwwkmwwkpwk.', '.kwwkkwkmwwkpwk.', '.kwwkykkmwwkpwk.', '.kwwkykkmkkkpwk.', '.kwwkykkmkGkpwk.', '.kwwkykkmkGkpwk.', '.kwwwwwwwwwwwwk.', '.kkkkkkkkkkkkkk.', _, _],
    chat: [_, '..kkkkkkkkkkkk..', '.kmmmmmmmmmmmmk.', '.kmmmmmmmmmmmmk.', '.kmkkmmkkmmkkmk.', '.kmkkmmkkmmkkmk.', '.kmmmmmmmmmmmmk.', '.kmmmmmmmmmmmmk.', '..kkkkmmkkkkkk..', '.....kmk........', '.....kk.........', _, _, _, _, _],
    game: [_, _, '...kkkkkkkkkk...', '..kllllllllllk..', '.kllllllllllllk.', '.kllkllllllpllk.', '.klkkkllllplplk.', '.kllkllllllpllk.', '.kllllllllllllk.', '.kllllkkkkllllk.', '..kllk....kllk..', '...kk......kk...', _, _, _, _],
    book: [_, '..kkkkkkkkkkk...', '..kpkwwwwwwwwk..', '..kpkwkkkkkkwk..', '..kpkwwwwwwwwk..', '..kpkwkkkkkwwk..', '..kpkwwwwwwwwk..', '..kpkwkkkkkkwk..', '..kpkwwwwwwwwk..', '..kpkwwwwwwwwk..', '..kpkwwwwwwwwk..', '..kpkkkkkkkkkk..', '..kpwwwwwwwwwk..', '...kkkkkkkkkkk..', _, _],
    add: [_, '......kkkk......', '......kggk......', '......kggk......', '......kggk......', '.kkkkkkggkkkkkk.', '.kggggggggggggk.', '.kggggggggggggk.', '.kkkkkkggkkkkkk.', '......kggk......', '......kggk......', '......kggk......', '......kkkk......', _, _, _],
    folder: [_, _, '.kkkkk..........', '.kyyyyk.........', '.kyyyyykkkkkkkk.', '.kyyyyyyyyyyyyk.', '.kkkkkkkkkkkkkk.', '.kyyyyyyyyyyyyk.', '.kyyyyyyyyyyyyk.', '.kyyyyyyyyyyyyk.', '.kyyyyyyyyyyyyk.', '.kyyyyyyyyyyyyk.', '.kyyyyyyyyyyyyk.', '.kkkkkkkkkkkkkk.', _, _],
    gear: [_, '......kkkk......', '...kk.kllk.kk...', '..kllkkllkkllk..', '...kllllllllk...', '..kkllkkkkllkk..', '.kllllkwwkllllk.', '.kllllkwwkllllk.', '..kkllkkkkllkk..', '...kllllllllk...', '..kllkkllkkllk..', '...kk.kllk.kk...', '......kkkk......', _, _, _],
  };
  // Pictures a service can use (the rest are for the desktop's own icons).
  var PICKS = ['code', 'git', 'list', 'board', 'bulb', 'music', 'globe', 'chart', 'chat', 'game', 'book'];

  function svg(name) {
    var rows = ART[name];
    if (!rows) return '';
    var out = '';
    for (var y = 0; y < rows.length; y++) {
      for (var x = 0; x < rows[y].length; x++) {
        var c = PAL[rows[y][x]];
        if (c) out += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="' + c + '"/>';
      }
    }
    return '<svg class="glyph" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">' + out + '</svg>';
  }

  window.docketGlyphs = { svg: svg, picks: PICKS, has: function (n) { return Object.prototype.hasOwnProperty.call(ART, n); } };
})();
