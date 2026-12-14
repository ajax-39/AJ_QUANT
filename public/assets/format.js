const formats=new Map();
export function formatNumber(value,digits=2){let format=formats.get(digits);if(!format){format=new Intl.NumberFormat('en-IN',{minimumFractionDigits:digits,maximumFractionDigits:digits});formats.set(digits,format);}return format.format(Number(value));}
