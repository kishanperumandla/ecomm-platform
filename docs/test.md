what if I write something like below...

const dbActualColumns = {name: "product_name",description: "product_description",price: "price",stockQuantity: "stock_quantity",isAvailable: "is_available",}

lets say I haev recived changes like below object.
const changes = {
name:"ABC",
description:"lorem ipsum",
price:100
}

and id is recieved like const id = 2;

let changesArr = object.entries(changes);

then changesArr will become something liekt his...

[['name', 'ABC'], ['description', 'lorem ipsum'], ['price', 100]],

now I will iterate to generate the coumns names with numarical assingment like $1, $2..etc.

const columnsArr = [],
const valuesArr = [],

for(i=0, i<=changesArr.length, i++){
let column = dbActualColumns[changesArr[i][0]];  
 let columnAssignemnt = `${column} = ${i+1}`;
columnsArr.push(columnAssignemnt);

    let val = changesArr[i][1];
    valuesArr.push(val);

}

valuesArr.push(id).

const queryText = `UPDATE users SET ${columnsArr.join(', ')} WHERE id=${columnsArr.length+1}` ;
