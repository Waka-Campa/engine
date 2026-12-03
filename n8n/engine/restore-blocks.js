/* The delete node replaces the items on the wire, so the blocks are read back
   from the node that built them. */
const blocks = $('Build Blocks').all().map(i => i.json).filter(j => !j.__empty);
return blocks.map(json => ({ json }));
