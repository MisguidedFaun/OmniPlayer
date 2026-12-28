;;
;; WebAssembly implementation for SearchStartCodePrefix() in asmjs.js
;;
(module
(import "i" "m" (memory 1))
(export "SearchStartCodePrefix" (func $SearchStartCodePrefix))
(func $SearchStartCodePrefix
	(param $pStream i32) (param $pStreamEnd i32) (result i32)
	(local $pTemp i32) (local $uByte i32)

	block $Return

	(br_if $Return (i32.gt_s
		(local.get $pStream)
		(local.tee $pTemp (i32.add (local.get $pStreamEnd) (i32.const -3)))))

	loop $LSearchStart

		(if (i32.gt_u
			(local.tee $uByte (i32.load8_u offset=2 (local.get $pStream)))
			(i32.const 1))
		(then
			;; Chrome 71 теряет скорость если эту проверку оформить по другому.
			(br_if $LSearchStart (i32.le_s
				(local.tee $pStream (i32.add (local.get $pStream) (i32.const 3)))
				(local.get $pTemp)))
			br $Return
		))
		(if (i32.load8_u offset=1 (local.get $pStream)) (then
			(br_if $LSearchStart (i32.le_s
				(local.tee $pStream (i32.add (local.get $pStream) (i32.const 2)))
				(local.get $pTemp)))
			br $Return
		))
		(if (i32.load8_u (local.get $pStream)) (then
			(br_if $LSearchStart (i32.le_s
				(local.tee $pStream (i32.add (local.get $pStream) (i32.const 1)))
				(local.get $pTemp)))
			br $Return
		))

	end

	(local.set $pTemp (local.get $pStream))
	;; Chrome 71 теряет скорость если прибавить 3.
	(local.set $pStream (i32.add (local.get $pStream) (i32.const 2)))

	(if (i32.eqz (local.get $uByte)) (then
		loop  $LSearchEnd
			(br_if $Return (i32.eq
				(local.tee $pStream (i32.add (local.get $pStream) (i32.const 1)))
				(local.get $pStreamEnd)))
			(br_if $LSearchEnd (i32.eqz (local.tee $uByte (i32.load8_u (local.get $pStream)))))
		end
	))

	(if (i32.ne (local.get $uByte) (i32.const 1)) (then
		(return (i32.const -2))
	))
 
	(i32.store (i32.const 0)
		(i32.add
			(i32.const 1)
			(i32.sub
				(local.get $pStream)
				(local.get $pTemp))))
	;; Firefox 64 теряет скорость если выполнить return $pTemp.
	;; https://bugzilla.mozilla.org/show_bug.cgi?id=1512148
	(local.set $pStreamEnd (local.get $pTemp))

	end $Return
	(return (local.get $pStreamEnd))
))
