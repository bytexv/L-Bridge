//go:build darwin && cgo

package main

/*
#cgo LDFLAGS: -framework Security -framework CoreFoundation
#cgo CFLAGS: -Wno-deprecated-declarations
#include <Security/Security.h>
#include <stdlib.h>
#include <string.h>
static int credential(int op, char *id, char *value, void **data, UInt32 *size) {
 SecKeychainItemRef item=NULL;
 OSStatus status=SecKeychainFindGenericPassword(NULL,strlen(id),id,3,"api",op==0?size:NULL,op==0?data:NULL,&item);
 if(status==errSecItemNotFound){
   if(op==2)return 0;
   if(op==1)return SecKeychainAddGenericPassword(NULL,strlen(id),id,3,"api",strlen(value),value,NULL);
 }
 if(status==0){
   if(op==1)status=SecKeychainItemModifyAttributesAndData(item,NULL,strlen(value),value);
   if(op==2)status=SecKeychainItemDelete(item);
   CFRelease(item);
 }
 return status;
}
*/
import "C"
import (
	"errors"
	"unsafe"
)

func vault(op, id, value string) (string, error) {
	i, v := C.CString(id), C.CString(value)
	defer C.free(unsafe.Pointer(i))
	defer C.free(unsafe.Pointer(v))
	var data unsafe.Pointer
	var n C.UInt32
	if C.credential(map[string]C.int{"save": 1, "remove": 2}[op], i, v, &data, &n) != 0 {
		return "", errors.New("keychain unavailable")
	}
	if data == nil {
		return "", nil
	}
	defer C.SecKeychainItemFreeContent(nil, data)
	return C.GoStringN((*C.char)(data), C.int(n)), nil
}
